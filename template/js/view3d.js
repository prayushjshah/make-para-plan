// 3D model (three.js): every floor is its own drawn outline, stretched with
// the model and extruded to its floor-to-floor height, with the façade fins
// this building is drawn with. A selected floor gets five arrows: its four
// sides (each façade on its own) and its height. Floors above a selected one
// turn to ghosts so its plate shows from above.
// Plan (x east, y north, z up) maps to three.js (x, z, −y).
(function (DW) {
  'use strict';
  const COL = {
    basement: 0xc9cdb9, ground: 0xcfe3e0, podium: 0xd6e6bd, typical: 0xbfe0d6, refuge: 0xf6cf98, roof: 0xe2e4d6,
    slab: 0x6f745f, sel: 0xf2ea4b, handle: 0x4f6a2c, hot: 0xe4d61d, fin: 0x8f9a7c,
  };
  const V = (x, y, z) => new THREE.Vector3(x, z, -y);

  class View3D {
    constructor(app, canvas, opts) {
      this.app = app; this.canvas = canvas; this.opts = opts || {};
      this.r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
      this.r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      this.r.setClearColor(0xf2f5e7, 1);
      this.scene = new THREE.Scene();
      this.cam = new THREE.PerspectiveCamera(35, 1, 0.5, 4000);
      this.scene.add(new THREE.HemisphereLight(0xffffff, 0xc9cdb9, 0.85));
      const sun = new THREE.DirectionalLight(0xffffff, 0.55); sun.position.set(-80, 200, 120); this.scene.add(sun);
      const ground = new THREE.Mesh(new THREE.CircleGeometry(120, 64), new THREE.MeshLambertMaterial({ color: 0xe3e8d2, transparent: true, opacity: 0.72, depthWrite: false }));
      ground.rotation.x = -Math.PI / 2; ground.position.set(0, -0.02, 0); this.ground = ground; this.scene.add(ground);
      this.root = new THREE.Group(); this.scene.add(this.root);
      this.handles = new THREE.Group(); this.scene.add(this.handles);
      this.orb = { theta: -0.95, phi: 1.12, dist: this.opts.mini ? 150 : 175, target: new THREE.Vector3(0, 20, 0) };
      this.ray = new THREE.Raycaster();
      this.ptrs = new Map();
      canvas.addEventListener('pointerdown', (e) => this.down(e));
      canvas.addEventListener('pointermove', (e) => this.move(e));
      canvas.addEventListener('pointerup', (e) => this.up(e));
      canvas.addEventListener('pointercancel', (e) => this.up(e, true));
      canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.orb.dist = Math.max(25, Math.min(700, this.orb.dist * Math.pow(1.0012, e.deltaY))); this.zoomed(); }, { passive: false });
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      new ResizeObserver(() => this.resize()).observe(canvas);
      this.resize();
    }
    resize() {
      const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
      if (!w || !h) return;
      this.r.setSize(w, h, false);
      this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
      this.request();
    }
    request() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); }
    zoomed() { if (this.handleMeshes && this.handleMeshes.length) this.buildHandles(); this.request(); }
    render() {
      const o = this.orb, t = o.target;
      this.cam.position.set(t.x + o.dist * Math.sin(o.phi) * Math.cos(o.theta), t.y + o.dist * Math.cos(o.phi), t.z + o.dist * Math.sin(o.phi) * Math.sin(o.theta));
      this.cam.lookAt(t);
      this.r.render(this.scene, this.cam);
    }
    frame(L) {
      const D = this.D || this.app.D, c = D.plate, cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
      // distance from the building's size, so any plate and height fits the view
      const size = Math.max(c.x1 - c.x0, c.y1 - c.y0, D.height - D.levels[0].rl, 10), far = size * (this.opts.mini ? 2.3 : 2.7);
      if (this.ground) { this.ground.position.set(cx, (D.levels[D.ai] ? D.levels[D.ai].rl : 0) - 0.02, -cy); this.ground.scale.setScalar(Math.max(1, size / 60)); }
      if (L) { this.orb.target.set(cx, L.rl + L.h / 2, -cy); this.orb.dist = Math.max(this.orb.dist * 0.6, size * 1.2); }
      else { this.orb.target.set(cx, (D.levels[0].rl + D.height) / 2, -cy); this.orb.dist = far; }
      this.zoomed();
    }
    clear(group) {
      for (const o of group.children.slice()) {
        group.remove(o);
        o.traverse((c) => { if (c.geometry) c.geometry.dispose(); if (c.material) (Array.isArray(c.material) ? c.material : [c.material]).forEach((m) => m.dispose()); });
      }
    }

    build(S, D, sel) {
      this.S = S; this.D = D; this.sel = sel;
      this.clear(this.root);
      this.pickables = [];
      const mats = {};
      const M = (hex, op) => mats[hex + ':' + op] || (mats[hex + ':' + op] = new THREE.MeshLambertMaterial({ color: hex, transparent: op < 1, opacity: op }));
      const edge = [], fin = [];
      const seg = (arr, x0, y0, z0, x1, y1, z1) => { const a = V(x0, y0, z0), b = V(x1, y1, z1); arr.push(a.x, a.y, a.z, b.x, b.y, b.z); };
      const cut = sel != null && D.levels[sel] ? D.levels[sel].rl : Infinity;
      const prism = (o, z0, z1, m) => { // an outline extruded from z0 to z1
        const sh = new THREE.Shape();
        o.forEach((p, k) => (k ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1])));
        const geo = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.05, z1 - z0), bevelEnabled: false });
        geo.rotateX(-Math.PI / 2); geo.translate(0, z0, 0);
        const mesh = new THREE.Mesh(geo, m);
        this.root.add(mesh);
        return mesh;
      };
      for (const L of D.levels) {
        const o = L.outline;
        if (!o || o.length < 3) continue;
        const on = L.i === sel, z0 = L.rl + 0.3, z1 = L.rl + L.h;
        if (L.rl > cut) { // cutaway: ghosts above the selected floor
          const gh = prism(o, L.rl, z1, M(0xffffff, 0.06)); gh.userData.i = L.i; this.pickables.push(gh);
          o.forEach((p, k) => { const q = o[(k + 1) % o.length]; seg(fin, p[0], p[1], L.rl, q[0], q[1], L.rl); });
          continue;
        }
        const slab = prism(o, L.rl, z0, M(on ? 0xb9a900 : COL.slab, 1)); slab.userData.i = L.i; this.pickables.push(slab);
        if (L.zone === 'roof' && !L.top) { // terrace and roofs: parapet only (rooftop structures flagged top: solid)
          const pz = Math.min(z1, L.rl + 1.2);
          const body = prism(o, z0, pz, M(on ? COL.sel : COL.roof, 0.9)); body.userData.i = L.i; this.pickables.push(body);
        } else if (L.units) { // typical floors: one volume per unit, in its colour; the cores solid
          for (const u of L.units) {
            const c = new THREE.Color(DW.unitColor(u));
            if (on && this.app.unit === u.k) c.set(COL.sel);
            const m = new THREE.MeshLambertMaterial({ color: c, transparent: !on, opacity: on ? 1 : 0.85 });
            for (const cell of u.cells) {
              if (cell.length < 3 || DW.polyArea(cell) < 0.05) continue;
              const v = prism(cell, z0, z1 - 0.02, m); v.userData.i = L.i; v.userData.unit = u.k; this.pickables.push(v);
            }
          }
          for (const c of L.seg.cores) { const v = prism([[c[0], c[1]], [c[2], c[1]], [c[2], c[3]], [c[0], c[3]]], z0, z1 - 0.02, M(0xa9ae98, 1)); v.userData.i = L.i; this.pickables.push(v); }
        } else {
          const col = on ? COL.sel : COL[L.zone] || COL.typical, op = on ? 0.95 : L.zone === 'basement' ? 0.4 : 0.82;
          const body = prism(o, z0, z1 - 0.02, M(col, op)); body.userData.i = L.i; this.pickables.push(body);
        }
        // outline edges, and fins along every façade (0.75 m apart) above ground
        o.forEach((p, k) => {
          const q = o[(k + 1) % o.length];
          seg(edge, p[0], p[1], z0, q[0], q[1], z0); seg(edge, p[0], p[1], z1, q[0], q[1], z1);
          if (L.zone === 'basement' || L.zone === 'roof') return;
          const len = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.floor(len / 0.75);
          for (let s = 0; s <= n; s++) { const t = n ? s / n : 0, x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t; seg(fin, x, y, z0, x, y, z1); }
        });
        if (on) this.root.add(this.planLines(D, L));
      }
      const lineSet = (arr, color, opacity) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
        this.root.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity })));
      };
      lineSet(edge, 0x3d4430, 0.7);
      lineSet(fin, COL.fin, this.opts.mini ? 0.18 : 0.32);
      this.buildHandles();
      this.request();
    }
    // the selected floor's drawing on its slab
    planLines(D, L) {
      const src = DW_DRAWINGS.plans[L.src], pos = [], z = L.rl + 0.32;
      for (const g of ['wall', 'col', 'open', 'stair']) {
        const a = (src && src.groups[g]) || [];
        for (let i = 0; i < a.length; i += 4) {
          for (const [c, d] of DW.pushSegment([D.X(a[i]), D.Y(a[i + 1])], [D.X(a[i + 2]), D.Y(a[i + 3])], L.pushes || [])) {
            const p = V(c[0], c[1], z), q = V(d[0], d[1], z); pos.push(p.x, p.y, p.z, q.x, q.y, q.z);
          }
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x24271d }));
    }
    rect(L) {
      const o = L.outline, xs = o.map((p) => p[0]), ys = o.map((p) => p[1]);
      return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    }
    buildHandles() {
      this.clear(this.handles);
      this.handleMeshes = [];
      const L = this.D && this.D.levels[this.sel];
      if (!L || !L.outline || this.opts.mini) return;
      const r = this.rect(L), zm = L.rl + L.h / 2, mx = (r.x0 + r.x1) / 2, my = (r.y0 + r.y1) / 2;
      const mk = (axis, p, rot) => {
        const g = new THREE.Group();
        const mat = new THREE.MeshLambertMaterial({ color: this.hot === axis ? COL.hot : COL.handle });
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 2.6, 16), mat);
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.85, 1.8, 20), mat); tip.position.y = 2.1;
        const knob = new THREE.Mesh(new THREE.SphereGeometry(0.75, 20, 14), new THREE.MeshLambertMaterial({ color: 0xffffff })); knob.position.y = -1.3;
        const grab = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 6, 12), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
        grab.position.y = 0.4;
        g.add(stem, tip, knob, grab);
        g.rotation.set(rot[0], rot[1], rot[2]);
        g.position.copy(p);
        g.scale.setScalar(Math.max(1, this.orb.dist / 110));
        g.traverse((m) => { m.userData.axis = axis; });
        this.handles.add(g);
        this.handleMeshes.push(grab, stem, tip, knob);
      };
      mk('E', V(r.x1 + 2.8, my, zm), [0, 0, -Math.PI / 2]);
      mk('W', V(r.x0 - 2.8, my, zm), [0, 0, Math.PI / 2]);
      mk('N', V(mx, r.y1 + 2.8, zm), [-Math.PI / 2, 0, 0]);
      mk('S', V(mx, r.y0 - 2.8, zm), [Math.PI / 2, 0, 0]);
      mk('h', V(mx, my, L.rl + L.h + 2.6), [0, 0, 0]);
    }

    // ------------------------------------------------------- interaction
    ndc(e) {
      const b = this.canvas.getBoundingClientRect();
      return new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
    }
    hit(e, list) { this.ray.setFromCamera(this.ndc(e), this.cam); return this.ray.intersectObjects(list, false)[0]; }
    onPlane(e, p, n) {
      this.ray.setFromCamera(this.ndc(e), this.cam);
      const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(n, p), out = new THREE.Vector3();
      return this.ray.ray.intersectPlane(pl, out) ? out : null;
    }
    down(e) {
      this.canvas.focus({ preventScroll: true });
      try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* gone */ }
      this.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.ptrs.size > 1) { this.drag = null; this.pinch = { d: this.spread(), dist: this.orb.dist }; return; }
      const h = e.button === 0 && this.handleMeshes && this.hit(e, this.handleMeshes);
      if (h) {
        const axis = h.object.userData.axis, L = this.D.levels[this.sel], r = this.rect(L);
        const anchor = V((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, L.rl + L.h / 2);
        const n = axis === 'h' ? new THREE.Vector3().subVectors(this.cam.position, anchor).setY(0).normalize() : new THREE.Vector3(0, 1, 0);
        const p0 = this.onPlane(e, anchor, n);
        if (p0) { this.drag = { axis, anchor, n, p0, start: this.app.beginDrag(axis, this.sel) }; this.hot = axis; this.buildHandles(); this.request(); return; }
      }
      this.orbit = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey, moved: false, o: { ...this.orb, target: this.orb.target.clone() } };
    }
    spread() { const [a, b] = [...this.ptrs.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; }
    move(e) {
      if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.pinch && this.ptrs.size > 1) { this.orb.dist = Math.max(25, Math.min(700, this.pinch.dist * this.pinch.d / this.spread())); return this.request(); }
      if (this.drag) {
        const p = this.onPlane(e, this.drag.anchor, this.drag.n);
        if (!p) return;
        const d = p.clone().sub(this.drag.p0), a = this.drag.axis;
        const delta = a === 'E' ? d.x : a === 'W' ? -d.x : a === 'N' ? -d.z : a === 'S' ? d.z : d.y;
        this.app.dragTo(a, this.sel, this.drag.start, delta);
        return;
      }
      if (this.orbit) {
        const dx = e.clientX - this.orbit.x, dy = e.clientY - this.orbit.y;
        if (Math.hypot(dx, dy) > 3) this.orbit.moved = true;
        if (this.orbit.pan) {
          const k = this.orb.dist / 900, th = this.orb.theta;
          const right = new THREE.Vector3(-Math.sin(th), 0, Math.cos(th));
          this.orb.target.copy(this.orbit.o.target).addScaledVector(right, -dx * k).add(new THREE.Vector3(0, dy * k, 0));
        } else {
          this.orb.theta = this.orbit.o.theta + dx * 0.006;
          this.orb.phi = Math.max(0.12, Math.min(1.62, this.orbit.o.phi - dy * 0.006));
        }
        if (this.opts.onOrbit) this.opts.onOrbit();
        return this.request();
      }
      const h = this.handleMeshes && this.hit(e, this.handleMeshes);
      const axis = h ? h.object.userData.axis : null;
      this.canvas.style.cursor = axis ? 'grab' : 'default';
      if (axis !== this.hot) { this.hot = axis; this.buildHandles(); this.request(); }
    }
    up(e, cancel) {
      this.ptrs.delete(e.pointerId);
      if (this.pinch) { if (this.ptrs.size < 2) this.pinch = null; return; }
      if (this.drag) { this.app.endDrag(this.drag.axis, cancel); this.drag = null; this.hot = null; this.buildHandles(); this.request(); return; }
      if (this.orbit && !this.orbit.moved && !cancel) {
        const h = this.hit(e, this.pickables || []);
        this.app.selectLevel(h ? h.object.userData.i : null);
        if (h && h.object.userData.unit != null) { this.app.unit = h.object.userData.unit; this.app.render(); }
      }
      this.orbit = null;
    }
    png() { this.render(); return new Promise((res) => this.canvas.toBlob(res, 'image/png')); }
  }
  DW.View3D = View3D;
})(window.DW = window.DW || {});
