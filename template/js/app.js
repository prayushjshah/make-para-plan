// App shell: one state, one derive, four views. Model (3D), Linked (a plan,
// an elevation, a section and the 3D side by side, all live), Sheets (the
// whole set) and Numbers. Every edit goes through apply(): history,
// re-derive, and every open drawing redraws — while a handle is still moving.
(function (DW) {
  'use strict';
  const SLUG = (window.DW_BUILDING && window.DW_BUILDING.slug) || 'building';
  const KEY = SLUG + ':model:v1';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const f2 = (v) => DW.f2(v);
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (_) { return null; } },
    set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (_) { /* private mode */ } },
  };
  const ICON = {
    h: '<svg viewBox="0 0 24 24"><path d="M12 3v18M7 8l5-5 5 5M7 16l5 5 5-5"/></svg>',
    fl: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M5 9h14M5 15h14"/></svg>',
    ar: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 12h16M12 4v16"/></svg>',
    lk: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></svg>',
  };
  const STEP = 0.05, q = (v) => Math.round(v / STEP) * STEP;

  const A = {
    view: 'linked', sel: null, hist: [], fut: [], changed: new Set(), allOffice: false, scope: 'type', unit: null,
    sheet: null, panes: [],

    init() {
      this.base = DW.initial(window.DW_BUILDING);
      const saved = store.get();
      this.S = saved && saved.levels && saved.grow && saved.layouts && saved.sig === this.base.sig && saved.levels.every((l) => l.noPlan || DW.planFor(l.src) || DW.prep().rl0[l.src] != null) ? saved : DW.clone(this.base);
      this.D = DW.derive(this.S);
      this.D0 = DW.derive(this.base);
      this.v3 = new DW.View3D(this, $('#c3d'));
      this.mini = new DW.View3D(this, $('#c3m'), { mini: true });
      // default panes: the reference floor's plan, the first elevation, the first section
      const sh = this.D.sheets, first = (k) => (sh.find((s) => s.kind === k) || {}).id;
      const refPlan = (sh.find((s) => s.kind === 'plan' && s.src === DW_DRAWINGS.ref) || sh.find((s) => s.kind === 'plan') || {}).id;
      this.sheet = refPlan;
      this.panes = [
        { el: $('#pane-a'), canvas: $('#pane-a canvas'), sheet: refPlan },
        { el: $('#pane-b'), canvas: $('#pane-b canvas'), sheet: first('elevation') || first('section') || refPlan },
        { el: $('#pane-c'), canvas: $('#pane-c canvas'), sheet: first('section') || first('elevation') || refPlan },
      ];
      document.title = (window.DW_BUILDING.name || 'Building') + ' · Linked set';
      const brand = document.querySelector('.brand b'); if (brand) brand.textContent = window.DW_BUILDING.name || 'Building';
      this.big = { el: $('#view-sheets .paper'), canvas: $('#c2d'), sheet: refPlan, big: true };
      for (const p of [...this.panes, this.big]) this.wirePane(p);
      this.wire();
      this.show(this.view);
      this.v3.frame(); this.mini.frame();
      if (saved) this.snack('Restored your last session.', { label: 'Start from the drawing', fn: () => this.reset() });
    },

    // ----------------------------------------------------------- editing
    apply(fn, o) {
      o = o || {};
      const before = DW.clone(this.S), D0 = this.D;
      const msg = fn(this.S);
      if (!msg) return;
      this.D = DW.derive(this.S);
      if (!o.live) { this.hist.push(before); if (this.hist.length > 120) this.hist.shift(); this.fut = []; store.set(this.S); }
      const ch = this.diff(D0, this.D);
      if (!o.live) this.changed = ch;
      this.render(o.live);
      if (!o.live) this.snack(msg + ' · ' + this.ripple(ch), { label: 'Undo', fn: () => this.undo() });
    },
    // which drawings an edit moved
    diff(D0, D1) {
      const sig = (D, sh) => {
        if (sh.kind === 'plan') {
          const L = D.levels.find((x) => 'p-' + x.uid === sh.id);
          return L ? L.title + L.rl + '|' + L.h + '|' + L.area : '';
        }
        return D.levels.map((L) => L.src + L.rl + ':' + L.h).join() + '|' + JSON.stringify(D.plate);
      };
      const out = new Set();
      for (const sh of D1.sheets) { const s0 = D0.sheets.find((x) => x.id === sh.id); if (!s0 || sig(D0, s0) !== sig(D1, sh)) out.add(sh.id); }
      return out;
    },
    ripple(ch) {
      const n = ch.size, total = this.D.sheets.length;
      return (n === total ? 'all ' + n + ' drawings' : n + ' of ' + total + ' drawings') + ', the 3D and the statements updated';
    },
    undo() { this.step(this.hist, this.fut, 'Undone'); },
    redo() { this.step(this.fut, this.hist, 'Redone'); },
    step(from, to, label) {
      if (!from.length) return;
      to.push(DW.clone(this.S));
      this.S = from.pop();
      this.D = DW.derive(this.S);
      if (this.sel != null && this.sel >= this.S.levels.length) this.sel = null;
      store.set(this.S); this.changed = new Set();
      this.render(); this.snack(label + '.');
    },
    reset() { this.apply((S) => { const b = DW.clone(this.base); Object.keys(S).forEach((k) => delete S[k]); Object.assign(S, b); return 'Back to the drawing'; }); },

    // drags (3D arrows or drawing handles): live, one history entry at the end
    beginDrag(axis, i) {
      this.dragBefore = DW.clone(this.S); this.dragMsg = null;
      const l = this.S.levels[i], m = /^u(\d+)([EWNS])$/.exec(axis || '');
      let pv = 0;
      if (m) { const lo = DW.layoutOf(this.S, i), u = lo && lo.lay.units[+m[1]]; pv = (u && u.push && u.push[m[2]]) || 0; }
      return { grow: { ...this.S.grow }, h: l ? l.h : 0, i, pv, scope: this.unitScope(i) };
    },
    dragTo(axis, i, start, delta) {
      this.apply((S) => {
        let m;
        const um = /^u(\d+)([EWNS])$/.exec(axis), dm = /^d([xy])(\d+)$/.exec(axis);
        if (dm) m = DW.edit.unitMove(S, i, start.scope, dm[1], +dm[2], delta);
        else if (um) m = DW.edit.unitPush(S, i, start.scope, +um[1], um[2], q(start.pv + delta));
        else if (/^[EWNS]$/.test(axis)) m = DW.edit.grow(S, axis, q(start.grow[axis] + delta));
        else m = DW.edit.height(S, i, q(start.h + delta), this.allOffice && DW.TOWER.includes(S.levels[i].zone));
        if (m) this.dragMsg = m;
        return m;
      }, { live: true });
    },
    endDrag(axis, cancel) {
      const before = this.dragBefore;
      this.dragBefore = null;
      if (!before) return;
      if (cancel || JSON.stringify(before) === JSON.stringify(this.S)) { this.S = before; this.D = DW.derive(this.S); this.render(); return; }
      const after = DW.clone(this.S), msg = this.dragMsg || 'Edited';
      this.S = before; this.D = DW.derive(this.S);
      this.apply((S) => { Object.keys(S).forEach((k) => delete S[k]); Object.assign(S, after); return msg; });
    },
    selectLevel(i) { if (i !== this.sel) this.unit = null; this.sel = i; this.render(); if (i != null && this.view === 'model') this.v3.frame(this.D.levels[i]); },

    // ------------------------------------------------------------ render
    render(live) {
      this.renderKpis();
      if (this.view === 'model') { this.v3.build(this.S, this.D, this.sel); this.renderLevels(); this.renderSide(); }
      if (this.view === 'linked') { this.mini.build(this.S, this.D, this.sel); this.panes.forEach((p) => this.drawPane(p)); if (!live) this.renderLinkedBar(); }
      if (this.view === 'sheets') { if (!live) { this.renderShelf(); this.renderSheetSide(); } this.drawPane(this.big); }
      if (this.view === 'numbers' && !live) DW.renderNumbers($('#numbers'), this.S, this.D, this.D0);
      $('[data-act=undo]').disabled = !this.hist.length;
      $('[data-act=redo]').disabled = !this.fut.length;
    },
    renderKpis() {
      const D = this.D, T = D.totals, g = this.S.grow, moved = ['N', 'E', 'S', 'W'].filter((k) => g[k]);
      const k = (icon, val, label) => '<div class="kpi"><i>' + icon + '</i><div><b>' + val + '</b><small>' + label + '</small></div></div>';
      const html = k(ICON.h, f2(D.height) + ' m', 'height to roof') +
        k(ICON.fl, D.floors + ' + ' + D.levels.filter((L) => L.zone === 'basement').length + 'B', 'floors · basements') +
        k(ICON.ar, f2(T.above), 'gross m², ground & above') +
        k(ICON.ar, f2(T.below), 'gross m², basements') +
        k(ICON.lk, D.sheets.length, 'drawings, all linked') +
        (moved.length ? k(ICON.ar, moved.map((s) => s + (g[s] > 0 ? '+' : '') + g[s].toFixed(2)).join(' '), 'façades moved') : '');
      const el = $('#kpis'), prev = this.kpiPrev;
      el.innerHTML = html;
      if (prev) [...el.children].forEach((c, i) => { if (prev[i] !== c.innerHTML) { c.classList.add('flash'); setTimeout(() => c.classList.remove('flash'), 700); } });
      this.kpiPrev = [...el.children].map((c) => c.innerHTML);
    },

    // --------------------------------------------------------- model view
    renderLevels() {
      const D = this.D, zones = [['Roof', 'roof'], ['Typical floors', ['typical', 'refuge']], ['Ground & podium', ['podium', 'ground']], ['Basements', 'basement']];
      const dot = (L) => ({ basement: '#c9cdb9', ground: '#cfe3e0', podium: '#d6e6bd', typical: '#a9d6c9', refuge: '#f6cf98', roof: '#e2e4d6' }[L.zone]);
      let h = '';
      for (const [label, z] of zones) {
        const ls = D.levels.filter((L) => (Array.isArray(z) ? z.includes(L.zone) : L.zone === z)).reverse();
        if (!ls.length) continue;
        h += '<h4>' + label + '</h4>';
        for (const L of ls) h += '<button class="lv' + (L.i === this.sel ? ' on' : '') + '" data-level="' + L.i + '"><i class="dot" style="background:' + dot(L) + '"></i><span>' + esc(L.name) + (L.copy ? ' · new' : '') + '</span><em>' + (L.rl >= 0 ? '+' : '') + L.rl.toFixed(2) + '</em></button>';
      }
      const lv = $('#levels'), st = lv.scrollTop; lv.innerHTML = h; lv.scrollTop = st;
    },
    sideFields() {
      const g = this.S.grow;
      return '<h4 class="sec">Façades · every floor</h4><div class="sides">' + ['N', 'W', 'E', 'S'].map((k) =>
        '<label class="field"><span>' + DW.SIDE[k] + '</span>' + stepper('g' + k, g[k], 0.25) + '</label>').join('') + '</div>';
    },
    renderSide() {
      const D = this.D, S = this.S, L = this.sel != null ? D.levels[this.sel] : null;
      let h;
      if (!L) {
        h = '<h3>' + esc(S.name) + '</h3><p class="sub">' + esc(S.client) + ' · ' + esc(S.architect) + '</p>' +
          '<div class="stat"><span>Height to roof</span><b>' + f2(D.height) + ' m</b></div>' +
          '<div class="stat"><span>Floors above ground</span><b>' + D.floors + '</b></div>' +
          '<div class="stat"><span>Gross area, ground & above</span><b>' + f2(D.totals.above) + ' m²</b></div>' +
          this.sideFields() +
          '<p class="note">Pick a floor in the list or the model. Arrows on its four sides move each façade on its own; the up arrow changes its height. Every plan, elevation and section follows — open <b>Linked</b> to watch them move together.</p>' +
          '<div class="row-btns"><button class="tonal" data-act="frame">Frame building</button></div>';
      } else {
        h = '<h3>' + esc(L.name) + '</h3><p class="sub">' + esc(L.title) + ' · RL ' + (L.rl >= 0 ? '+' : '') + L.rl.toFixed(2) + '</p>';
        if (!(L.i === D.levels.length - 1 && !L.outline)) h += '<label class="field"><span>Floor-to-floor height</span>' + stepper('h', L.h, 0.05) + '</label>';
        if (DW.TOWER.includes(L.zone)) h += '<div class="toggle"><span>Apply to all typical floors</span><button class="switch" role="switch" data-act="alloffice" aria-checked="' + !!this.allOffice + '" aria-label="Apply height to all typical floors"></button></div>';
        if (L.area) h += '<div class="stat"><span>Gross area</span><b>' + f2(L.area) + ' m²</b></div>';
        for (const a of L.areas || []) h += '<div class="stat"><span>' + (DW_DRAWINGS.standard.uses[a.kind] || { label: a.kind }).label + ' area</span><b>' + f2(a.area) + ' m²</b></div>';
        if (L.units) h += this.unitsPanel(L.i);
        h += this.sideFields();
        h += '<div class="row-btns">';
        if (DW.NUMBERED.includes(L.zone)) h += '<button class="tonal" data-act="add-floor">+ Typical floor above</button>';
        if (L.zone === 'typical') h += '<button class="text-btn" data-act="remove-floor">Remove floor</button>';
        if (L.outline) h += '<button class="text-btn" data-act="open-plan">Open its plan</button>';
        h += '</div>';
      }
      const el = $('#side-model'), ae = document.activeElement, key = ae && el.contains(ae) && ae.dataset.in;
      el.innerHTML = h;
      if (key) { const n = el.querySelector('[data-in="' + key + '"]'); if (n) n.focus(); }
    },

    // ------------------------------------------------------------ units
    unitScope(i) { const l = this.S.levels[i]; return l && l.layout ? 'floor' : this.scope; },
    // where a unit edit goes: the open plan (sheets) or the selected floor
    unitCtx() {
      if (this.view === 'sheets') { const sh = this.sheetById(this.big.sheet); return sh.kind === 'plan' && this.D.levels[sh.level].units ? { i: sh.level, scope: this.unitScope(sh.level) } : null; }
      const i = this.sel != null ? this.sel : null;
      return i != null && this.D.levels[i].units ? { i, scope: this.unitScope(i) } : null;
    },
    unitsPanel(i) {
      const S = this.S, L = this.D.levels[i], lo = DW.layoutOf(S, i), us = L.units, scope = this.unitScope(i);
      if (this.unit != null && this.unit >= us.length) this.unit = null;
      const k = this.unit, kind = lo.key === 'refuge' ? 'refuge floors' : 'typical floors';
      let h = '<h4 class="sec">Floor units</h4>';
      if (!lo.own) h += '<div class="scope" role="group" aria-label="Edits apply to"><button data-scope="type" aria-pressed="' + (scope === 'type') + '">All ' + kind + '</button><button data-scope="floor" aria-pressed="' + (scope === 'floor') + '">This floor only</button></div>';
      else h += '<p class="note">This floor has its own layout. <button class="text-btn" data-act="u-follow">Follow the ' + kind.replace(/s$/, '') + ' layout again</button></p>';
      for (const u of us) {
        h += '<div class="unit' + (u.k === k ? ' on' : '') + '" data-unit="' + u.k + '"><i class="dot" style="background:' + DW.unitColor(u) + '"></i>' +
          '<input data-uname="' + u.k + '" value="' + esc(u.name) + '" aria-label="Unit name">' +
          '<select data-uuse="' + u.k + '" aria-label="Use">' + Object.keys(DW.USES).map((x) => '<option value="' + x + '"' + (x === u.use ? ' selected' : '') + '>' + DW.USES[x].label + '</option>').join('') + '</select>' +
          (us.length > 1 ? '<input class="n" data-uarea="' + u.k + '" value="' + u.area.toFixed(2) + '" inputmode="decimal" aria-label="Area m²">' : '<b class="n">' + f2(u.area) + '</b>') + '</div>';
      }
      if (k != null) for (const side of ['N', 'W', 'E', 'S']) {
        if (!us[k].reach[side]) continue;
        const v = (us[k].push[side] || 0);
        h += '<label class="field"><span>' + esc(us[k].name) + ' · ' + DW.SIDE[side] + ' façade out (+) / in (−)</span><div class="stepper"><button data-push="' + k + '|' + side + '|-0.25" aria-label="In">−</button><input data-pushin="' + k + '|' + side + '" value="' + v.toFixed(2) + '" inputmode="decimal" aria-label="Façade push"><small>m</small><button data-push="' + k + '|' + side + '|0.25" aria-label="Out">+</button></div></label>';
      }
      h += '<div class="row-btns"><button class="tonal" data-act="u-split">Split ' + esc((k != null ? us[k] : us[0]).name) + '</button>' + (us.length > 1 ? '<button class="text-btn" data-act="u-merge">Merge with neighbour</button>' : '') + '</div>' +
        '<p class="note">Pick a unit, then split or merge it, set its use, or type an area (its longest shared divider moves). On the plan, drag a brown divider, or a unit\'s small façade arrow to push just its façade. Areas follow the outline, notches and all.</p>';
      return h;
    },

    // ------------------------------------------------------ drawing panes
    sheetById(id) { return this.D.sheets.find((s) => s.id === id) || this.D.sheets.find((s) => s.kind === 'plan'); },
    fit(p) {
      const r = p.canvas.getBoundingClientRect(), sh = this.sheetById(p.sheet), b = DW.sheetBounds(sh, this.S, this.D);
      if (!r.width) return;
      const k = Math.min(r.width / (b.x1 - b.x0), r.height / (b.y1 - b.y0)) * 0.96;
      p.sv = { k, x: (b.x0 + b.x1) / 2 - r.width / 2 / k, y: (b.y0 + b.y1) / 2 + r.height / 2 / k, id: sh.id };
    },
    drawPane(p) {
      const c = p.canvas, r = c.getBoundingClientRect();
      if (!r.width) return;
      const dpr = window.devicePixelRatio || 1;
      if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); p.sv = null; }
      const sh = this.sheetById(p.sheet);
      if (!p.sv || p.sv.id !== sh.id) this.fit(p);
      const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      DW.drawSheet(g, sh, this.S, this.D, { ...p.sv, w: r.width, h: r.height }, { handles: true, hot: p.hot, unit: sh.kind === 'plan' && (sh.level === this.sel || this.view === 'sheets') ? this.unit : null });
      if (p.label) p.label.textContent = sh.title;
    },
    wirePane(p) {
      const c = p.canvas;
      const pt = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      const world = (s) => [s[0] / p.sv.k + p.sv.x, p.sv.y - s[1] / p.sv.k];
      const handleAt = (s) => {
        if (!p.sv) return null;
        const sh = this.sheetById(p.sheet);
        let best = null;
        for (const h of DW.handles(sh, this.S, this.D)) {
          const x = (h.x - p.sv.x) * p.sv.k, y = (p.sv.y - h.y) * p.sv.k, d = Math.hypot(s[0] - x, s[1] - y);
          if (d < 14 && (!best || d < best.d)) best = { h, d };
        }
        return best && best.h;
      };
      c.addEventListener('pointerdown', (e) => {
        try { c.setPointerCapture(e.pointerId); } catch (_) { /* gone */ }
        const s = pt(e), h = handleAt(s);
        if (h) {
          const sh0 = this.sheetById(p.sheet);
          const i = /^lv/.test(h.id) ? h.level : sh0.kind === 'plan' ? sh0.level : this.sel != null ? this.sel : this.D.ai;
          if (h.unit != null) this.unit = h.unit;
          p.drag = { h, w0: world(s), start: this.beginDrag(h.id, i), i };
          return;
        }
        p.pan = { s, x: p.sv.x, y: p.sv.y };
      });
      c.addEventListener('pointermove', (e) => {
        const s = pt(e);
        if (p.drag) {
          const w = world(s), h = p.drag.h, dx = w[0] - p.drag.w0[0], dy = w[1] - p.drag.w0[1];
          if (/^lv/.test(h.id)) this.dragTo('h', h.level, p.drag.start, dy * h.sign);
          else if (h.div) this.dragTo(h.id, p.drag.i, p.drag.start, h.div.axis === 'x' ? w[0] : w[1]);
          else if (h.unit != null) this.dragTo(h.id, p.drag.i, p.drag.start, { E: dx, W: -dx, N: dy, S: -dy }[h.side]);
          else {
            const sh = this.sheetById(p.sheet);
            const out = sh.kind === 'plan' ? { E: dx, W: -dx, N: dy, S: -dy }[h.id] : h.dir[0] * dx;
            this.dragTo(h.id, p.drag.i, p.drag.start, out);
          }
          return;
        }
        if (p.pan) { p.sv.x = p.pan.x - (s[0] - p.pan.s[0]) / p.sv.k; p.sv.y = p.pan.y + (s[1] - p.pan.s[1]) / p.sv.k; this.drawPane(p); return; }
        const h = handleAt(s), id = h ? h.id : null;
        c.style.cursor = h ? (/^lv/.test(id) || id === 'N' || id === 'S' && this.sheetById(p.sheet).kind === 'plan' ? 'ns-resize' : 'ew-resize') : 'grab';
        if (id !== p.hot) { p.hot = id; this.drawPane(p); }
      });
      const end = (e, cancel) => { if (p.drag) { p.drag = null; this.endDrag('', cancel); } p.pan = null; };
      c.addEventListener('pointerup', (e) => end(e));
      c.addEventListener('pointercancel', (e) => end(e, true));
      c.addEventListener('dblclick', () => { p.sv = null; this.drawPane(p); });
      c.addEventListener('wheel', (e) => {
        e.preventDefault();
        const s = pt(e), w = world(s), k = Math.max(1, Math.min(200, p.sv.k * Math.pow(1.0015, -e.deltaY)));
        p.sv.k = k; p.sv.x = w[0] - s[0] / k; p.sv.y = w[1] + s[1] / k;
        this.drawPane(p);
      }, { passive: false });
    },
    renderLinkedBar() {
      const opts = (sel, kinds) => this.D.sheets.filter((s) => kinds.includes(s.kind)).map((s) => '<option value="' + s.id + '"' + (s.id === sel ? ' selected' : '') + '>' + esc(s.title) + '</option>').join('');
      this.panes.forEach((p, k) => {
        const sel = p.el.querySelector('select');
        const views = this.D.sheets.some((s) => s.kind !== 'plan');
        sel.innerHTML = k === 0 || !views ? opts(p.sheet, ['plan']) : opts(p.sheet, ['elevation', 'section']);
      });
    },

    // -------------------------------------------------------- sheets view
    renderShelf() {
      const list = this.D.sheets;
      if (!list.find((s) => s.id === this.big.sheet)) this.big.sheet = list[0].id;
      let h = '', grp = null;
      for (const sh of list) {
        if (sh.group !== grp) { grp = sh.group; h += '<h4>' + grp + '</h4>'; }
        h += '<button class="sheet-btn' + (sh.id === this.big.sheet ? ' on' : '') + (this.changed.has(sh.id) ? ' changed' : '') + '" data-sheet="' + sh.id + '"><canvas width="108" height="92" data-thumb="' + sh.id + '"></canvas><span>' + esc(sh.title) + '</span></button>';
      }
      const shelf = $('#shelf'), st = shelf.scrollTop; shelf.innerHTML = h; shelf.scrollTop = st;
      // thumbnails draw a little later, a few at a time, so the shelf stays quick
      const cs = [...shelf.querySelectorAll('canvas[data-thumb]')], S = this.S, D = this.D;
      clearTimeout(this.thumbT);
      const next = () => {
        for (let n = 0; n < 4 && cs.length; n++) {
          const c = cs.shift(), sh = list.find((s) => s.id === c.dataset.thumb), b = DW.sheetBounds(sh, S, D);
          const k = Math.min(c.width / (b.x1 - b.x0), c.height / (b.y1 - b.y0));
          DW.drawSheet(c.getContext('2d'), sh, S, D, { k, x: b.x0 - (c.width / k - (b.x1 - b.x0)) / 2, y: b.y1 + (c.height / k - (b.y1 - b.y0)) / 2, w: c.width, h: c.height }, { thumb: true });
        }
        if (cs.length) this.thumbT = setTimeout(next, 16);
      };
      next();
    },
    renderSheetSide() {
      const sh = this.sheetById(this.big.sheet), D = this.D;
      let h = '<h3 style="font-size:17px">' + esc(sh.title) + '</h3>';
      if (sh.kind === 'plan') {
        const L = D.levels[sh.level];
        h += '<p class="sub">RL ' + (L.rl >= 0 ? '+' : '') + L.rl.toFixed(2) + ' · ' + L.h.toFixed(2) + ' m floor to floor</p><div class="stat"><span>Gross area</span><b>' + f2(L.area) + ' m²</b></div>';
        if (L.units) h += this.unitsPanel(L.i);
      } else {
        const [l, r] = DW.viewEnds(DW.prep().views[sh.view]);
        h += '<p class="sub">' + (sh.kind === 'elevation' ? 'Elevation' : 'Section') + ' · ' + DW.SIDE[l] + ' on the left, ' + DW.SIDE[r] + ' on the right</p><div class="stat"><span>Height to roof</span><b>' + f2(D.height) + ' m</b></div>';
      }
      h += this.sideFields();
      h += '<p class="note">' + (sh.kind === 'plan' ? 'Drag the green arrows outside the plan to move a whole side, the small arrows on the façade to move one unit, or a brown divider to resize units.' : 'Drag the green arrows to move the façades at either end, or a ↕ floor line to change the height of the floor it closes.') + ' Every other drawing follows — open <b>Linked</b> to see them move together.</p>' +
        '<div class="row-btns"><button class="tonal" data-act="link-this">Show in Linked</button></div>';
      $('#side-sheet').innerHTML = h;
    },

    // ------------------------------------------------------------ wiring
    show(view) {
      this.view = view;
      for (const b of document.querySelectorAll('.seg button')) b.setAttribute('aria-selected', b.dataset.view === view);
      for (const v of ['model', 'linked', 'sheets', 'numbers']) $('#view-' + v).hidden = v !== view;
      if (view === 'model') this.v3.resize();
      if (view === 'linked') this.mini.resize();
      this.render();
    },
    wire() {
      document.querySelector('.seg').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) this.show(b.dataset.view); });
      document.addEventListener('click', (e) => this.click(e));
      document.addEventListener('change', (e) => this.change(e));
      document.addEventListener('keydown', (e) => this.key(e));
      $('#file').addEventListener('change', (e) => this.open(e.target.files[0]));
      window.addEventListener('resize', () => this.render());
    },
    click(e) {
      const t = e.target.closest('[data-act],[data-level],[data-sheet],[data-step],[data-scope],[data-push],[data-unit]');
      if (!t) { if (!e.target.closest('.menu')) document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')); return; }
      const d = t.dataset;
      if (d.act === 'menu') { t.parentElement.classList.toggle('open'); return; }
      document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open'));
      if (d.scope) { this.scope = d.scope; this.render(); return; }
      if (d.push) {
        const [k, side, dv] = d.push.split('|'), c = this.unitCtx();
        if (!c) return;
        const u = DW.layoutOf(this.S, c.i).lay.units[+k], cur = (u.push && u.push[side]) || 0;
        return this.apply((S) => DW.edit.unitPush(S, c.i, c.scope, +k, side, cur + +dv));
      }
      if (d.unit != null) {
        if (+d.unit === this.unit) return;
        this.unit = +d.unit;
        if (!/INPUT|SELECT/.test(e.target.tagName)) this.render(); else this.panes.concat(this.big).forEach((p) => this.drawPane(p));
        return;
      }
      if (d.level != null) { const i = +d.level; this.selectLevel(this.sel === i ? null : i); return; }
      if (d.sheet) { this.big.sheet = d.sheet; this.big.sv = null; this.render(); return; }
      if (d.step) { const [k, s] = d.step.split('|'); return this.apply((S) => this.setValue(S, k, this.current(k) + +s)); }
      const act = d.act;
      if (act === 'undo') this.undo();
      else if (act === 'redo') this.redo();
      else if (act === 'reset') this.reset();
      else if (act === 'frame') this.v3.frame();
      else if (act === 'fit') { this.big.sv = null; this.drawPane(this.big); }
      else if (act === 'fit-pane') { const p = this.panes[+d.pane]; p.sv = null; this.drawPane(p); }
      else if (act === 'alloffice') { this.allOffice = !this.allOffice; this.renderSide(); }
      else if (act === 'u-split' || act === 'u-merge' || act === 'u-follow') {
        const c = this.unitCtx(), k = this.unit != null ? this.unit : 0;
        if (!c) return;
        if (act === 'u-follow') { this.unit = null; this.apply((S) => DW.edit.unitFollow(S, c.i)); }
        else this.apply((S) => (act === 'u-split' ? DW.edit.unitSplit : DW.edit.unitMerge)(S, c.i, c.scope, k));
      }
      else if (act === 'export-set') this.exportSet();
      else if (act === 'export-xlsx') this.exportXlsx();
      else if (act === 'export-approval') this.exportApproval();
      else if (act === 'add-floor') { const i = this.sel; this.apply((S) => DW.edit.addTypical(S, i)); this.sel = i + 1; this.render(); }
      else if (act === 'remove-floor') { const i = this.sel; this.sel = null; this.apply((S) => DW.edit.remove(S, i)); }
      else if (act === 'open-plan') { this.big.sheet = 'p-' + this.D.levels[this.sel].uid; this.big.sv = null; this.show('sheets'); }
      else if (act === 'link-this') {
        const sh = this.sheetById(this.big.sheet), p = sh.kind === 'plan' ? this.panes[0] : sh.kind === 'elevation' ? this.panes[1] : this.panes[2];
        p.sheet = sh.id; p.sv = null; this.show('linked');
      }
      else if (act === 'export-json') this.download(new Blob([JSON.stringify(this.S, null, 1)], { type: 'application/json' }), SLUG + '-model.json', 'Model exported.');
      else if (act === 'export-png') this.exportPng();
      else if (act === 'export-dxf') this.exportDxf();
      else if (act === 'import') { $('#file').value = ''; $('#file').click(); }
    },
    current(k) {
      if (k === 'h') return this.S.levels[this.sel].h;
      if (/^g[EWNS]$/.test(k)) return this.S.grow[k[1]];
      return 0;
    },
    setValue(S, k, v) {
      if (!isFinite(v)) return null;
      if (k === 'h') return DW.edit.height(S, this.sel, v, this.allOffice && DW.TOWER.includes(S.levels[this.sel].zone));
      if (/^g[EWNS]$/.test(k)) return DW.edit.grow(S, k[1], v);
      return null;
    },
    change(e) {
      const t = e.target, d = t.dataset;
      if (d.in) this.apply((S) => this.setValue(S, d.in, parseFloat(t.value)));
      else if (d.uname != null || d.uuse != null || d.uarea != null || d.pushin) {
        const c = this.unitCtx();
        if (!c) return;
        if (d.uname != null) this.apply((S) => DW.edit.unitName(S, c.i, c.scope, +d.uname, t.value));
        else if (d.uuse != null) this.apply((S) => DW.edit.unitUse(S, c.i, c.scope, +d.uuse, t.value));
        else if (d.uarea != null) this.apply((S) => DW.edit.unitArea(S, c.i, c.scope, +d.uarea, parseFloat(t.value)));
        else { const [k, side] = d.pushin.split('|'); this.apply((S) => DW.edit.unitPush(S, c.i, c.scope, +k, side, parseFloat(t.value))); }
      }
      else if (d.pane != null && t.tagName === 'SELECT') { const p = this.panes[+d.pane]; p.sheet = t.value; p.sv = null; this.drawPane(p); }
    },
    key(e) {
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || '');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? this.redo() : this.undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); return this.redo(); }
      if (typing) { if (e.key === 'Enter') e.target.blur(); return; }
      if (e.key === 'Escape') this.selectLevel(null);
      const views = ['model', 'linked', 'sheets', 'numbers'];
      if (/^[1-4]$/.test(e.key)) this.show(views[+e.key - 1]);
    },

    // ---------------------------------------------------------- files
    download(blob, name, msg) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      if (msg) this.snack(msg);
    },
    exportPng() {
      if (this.view === 'sheets') $('#c2d').toBlob((b) => this.download(b, this.big.sheet + '.png', 'Sheet exported.'));
      else if (this.view === 'model') this.v3.png().then((b) => this.download(b, SLUG + '-3d.png', '3D view exported.'));
      else this.snack('Open Model or Sheets to export a picture.');
    },
    // the open sheet as ASCII DXF (R12), in metres, layers from the shared standard
    exportDxf() {
      const sh = this.sheetById(this.view === 'linked' ? this.panes[0].sheet : this.big.sheet), D = this.D, STD = DW_DRAWINGS.standard;
      const out = ['0', 'SECTION', '2', 'ENTITIES'];
      const n = (v) => (Math.round(v * 1e4) / 1e4).toString();
      const line = (layer, a, b) => out.push('0', 'LINE', '8', layer, '10', n(a[0]), '20', n(a[1]), '30', '0', '11', n(b[0]), '21', n(b[1]), '31', '0');
      const text = (layer, x, y, hgt, s) => out.push('0', 'TEXT', '8', layer, '10', n(x), '20', n(y), '30', '0', '40', String(hgt), '1', String(s).replace(/[^\x20-\x7e]/g, ''));
      const groups = (get, map) => {
        for (const grp of Object.keys(STD.groups)) {
          const a = get(grp); if (!a) continue;
          const layer = STD.groups[grp].dxf;
          for (let i = 0; i < a.length; i += 4) line(layer, map(a[i], a[i + 1]), map(a[i + 2], a[i + 3]));
        }
      };
      if (sh.kind === 'plan') {
        const L = D.levels[sh.level], src = DW_DRAWINGS.plans[L.src];
        groups((k) => src.groups[k], (x, y) => [D.X(x), D.Y(y)]);
        L.outline.forEach((p, k) => line(STD.export.outline, p, L.outline[(k + 1) % L.outline.length]));
        for (const a of L.areas) a.pts.forEach((p, k) => line(STD.export.area.replace('{KIND}', a.kind.toUpperCase()), p, a.pts[(k + 1) % a.pts.length]));
      } else {
        const V = DW.prep().views[sh.view], A = V.axis === 'x' ? D.X : D.Y, H = V.flip ? (a) => -A(a) : A;
        for (const L of D.levels) { const b = V.bands[L.src]; if (b) groups((k) => b[k], (a, dz) => [H(a), D.Z(L, dz)]); }
      }
      text(STD.export.title, 0, -6, 0.6, sh.title);
      out.push('0', 'ENDSEC', '0', 'EOF');
      this.download(new Blob([out.join('\r\n') + '\r\n'], { type: 'application/dxf' }), sh.id + '.dxf', sh.title + ' exported as DXF.');
    },
    // the whole set in one DXF, and the statements in Excel
    exportSet() {
      this.snack('Building the drawing set…');
      setTimeout(() => {
        const r = DW.setDxf(this.S, this.D);
        this.download(new Blob([r.text], { type: 'application/dxf' }), SLUG + '-drawing-set.dxf', 'Drawing set exported: ' + r.count + ' drawings on a grid, with the statement tables.');
      }, 30);
    },
    // the approval-ready set (MCGM PreDCR format), from the design as it stands now
    exportApproval() {
      this.snack('Building the approval set…');
      setTimeout(() => {
        try {
          const r = DW.approvalSet(DW.approvalOf(this.S, this.D));
          this.download(new Blob([r.text], { type: 'application/dxf' }), SLUG + '-approval-predcr.dxf',
            'Approval set exported: ' + r.plans + ' floor plans for ' + r.floors + ' floors, section and elevation, on PreDCR layers. Notes in the drawing list what to finish in PreDCR.');
        } catch (e) { this.snack('Approval set failed: ' + e.message); }
      }, 30);
    },
    exportXlsx() {
      this.snack('Writing the workbook…');
      DW.xlsx(this.S, this.D).then((b) => this.download(b, SLUG + '-statements.xlsx', 'Numbers exported to Excel.')).catch((e) => this.snack(e.message));
    },
    open(file) {
      if (!file) return;
      const rd = new FileReader();
      rd.onload = () => {
        let J;
        try { J = JSON.parse(rd.result); } catch (_) { return this.snack(file.name + ' is not valid JSON.'); }
        if (!J || !Array.isArray(J.levels) || !J.grow || !J.stretch) return this.snack(file.name + ' is not a building model from this app.');
        this.apply((S) => { Object.keys(S).forEach((k) => delete S[k]); Object.assign(S, J); return 'Opened ' + file.name; });
      };
      rd.readAsText(file);
    },
    snack(msg, action) {
      const el = $('#snack');
      el.innerHTML = '<span>' + esc(msg) + '</span>';
      if (action) { const b = document.createElement('button'); b.textContent = action.label; b.onclick = () => { el.classList.remove('on'); action.fn(); }; el.appendChild(b); }
      el.classList.add('on');
      clearTimeout(this.snackT);
      this.snackT = setTimeout(() => el.classList.remove('on'), 5200);
    },
  };

  function stepper(k, v, step) {
    return '<div class="stepper"><button data-step="' + k + '|' + (-step) + '" aria-label="Less">−</button><input data-in="' + k + '" value="' + (+v).toFixed(2) + '" inputmode="decimal" aria-label="' + k + '"><small>m</small><button data-step="' + k + '|' + step + '" aria-label="More">+</button></div>';
  }

  DW.app = A;
  window.addEventListener('DOMContentLoaded', () => A.init());
})(window.DW = window.DW || {});
