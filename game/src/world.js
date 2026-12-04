// The level: ground, buildings, trees, hedges, fences, cars and lamp posts
// built as real 3D shapes from a map plan, plus the collision shapes that
// people, bullets and grenades use.

import * as THREE from 'three';
import { SZ, SH } from './consts.js';
import { propMesh } from './rig.js';

export class World {
  constructor(scene, data, pal, plan, groundTex) {
    this.scene = scene;
    this.data = data;
    this.pal = pal;
    this.plan = plan;
    this.rects = [];     // {x0, z0, x1, z1, h}
    this.circles = [];   // {x, z, r, h, ref}
    this.group = new THREE.Group();
    scene.add(this.group);
    const [W, H] = plan.size;
    this.W = W; this.D = H * SZ;
    // Walkable area inside the border wall (hoods.paint_border).
    this.inner = { x0: 10, z0: 26 * SZ, x1: W - 10, z1: (H - 10) * SZ };
    this.buildGround(groundTex);
    this.buildBorder();
    plan.buildings.forEach(b => this.buildBuilding(b));
    plan.trees.forEach(t => this.buildTree(t));
    plan.hedges.forEach(h => this.buildHedge(h));
    plan.fences.forEach(f => this.buildFence(f));
    plan.cars.forEach(c => this.buildCar(c));
    plan.lights.forEach(l => this.buildLamp(l));
  }

  col(ramp, shade) {
    const i = this.data.ramps[ramp] * 16 + Math.max(0, Math.min(15, shade | 0));
    return this.pal[i];
  }

  mat(ramp, shade, extra) {
    return new THREE.MeshLambertMaterial(Object.assign({ color: this.col(ramp, shade) }, extra || {}));
  }

  rectOf(r) { return { x0: r[0], z0: r[1] * SZ, x1: r[2], z1: r[3] * SZ }; }

  buildGround(tex) {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.magFilter = THREE.LinearFilter;
    const g = new THREE.PlaneGeometry(this.W, this.D);
    g.rotateX(-Math.PI / 2);
    g.translate(this.W / 2, 0, this.D / 2);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex }));
    m.receiveShadow = true;
    this.group.add(m);
    // Beyond the map edge.
    const out = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: this.col('foliage', 3) }));
    out.position.set(this.W / 2, -0.5, this.D / 2);
    out.receiveShadow = true;
    this.group.add(out);
  }

  buildBorder() {
    const { x0, z0, x1, z1 } = this.inner, W = this.W, D = this.D, h = 28;
    const m = this.mat('concrete', 7);
    const wall = (a, b, c, d) => {
      const g = new THREE.BoxGeometry(c - a, h, d - b);
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set((a + c) / 2, h / 2, (b + d) / 2);
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
      this.rects.push({ x0: a, z0: b, x1: c, z1: d, h: 200 });
    };
    wall(0, 0, W, z0); wall(0, z1, W, D); wall(0, z0, x0, z1); wall(x1, z0, W, z1);
  }

  wallTexture(b, faceW, wallH, door) {
    const ppu = 2;
    const cw = Math.min(1024, Math.max(16, Math.round(faceW * ppu)));
    const ch = Math.max(16, Math.round(wallH * ppu));
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const x = cv.getContext('2d');
    const css = (ramp, shade) => '#' + this.col(ramp, shade).getHexString(THREE.SRGBColorSpace);
    x.fillStyle = css(b.wall, 9); x.fillRect(0, 0, cw, ch);
    // Subtle noise.
    for (let i = 0; i < cw * ch / 40; i++) {
      x.fillStyle = Math.random() < 0.5 ? css(b.wall, 8) : css(b.wall, 10);
      x.fillRect(Math.random() * cw, Math.random() * ch, 2, 2);
    }
    if (b.wall === 'brick') {
      x.fillStyle = css('brick', 6);
      for (let y = 6; y < ch; y += 8) {
        x.fillRect(0, y, cw, 1);
        for (let xx = ((y / 8) | 0) % 2 ? 0 : 10; xx < cw; xx += 20) x.fillRect(xx, y - 7, 1, 7);
      }
    }
    const s = cw / faceW;   // pixels per world unit across
    const v = ch / wallH;
    x.fillStyle = css(b.roof, 3); x.fillRect(0, 0, cw, 4);
    x.fillStyle = css(b.wall, 5); x.fillRect(0, ch - 5, cw, 5);
    // Windows: two rows on tall buildings.
    const rows = wallH > 110 ? [0.18, 0.52] : [0.28];
    const doorAt = door == null ? null : door * s;
    for (const ry of rows) {
      const wy0 = ry * ch, wy1 = wy0 + 0.26 * ch;
      for (let wx = 16 * s; wx < cw - 34 * s; wx += 46 * s) {
        if (doorAt != null && Math.abs(wx + 11 * s - doorAt) < 30 * s && ry === rows[rows.length - 1] && rows.length === 1) continue;
        if (doorAt != null && Math.abs(wx + 11 * s - doorAt) < 30 * s && ry === rows[rows.length - 1]) continue;
        x.fillStyle = css(b.wall, 12); x.fillRect(wx - 2 * s, wy0 - 3, 26 * s, wy1 - wy0 + 6);
        x.fillStyle = css('teal', 4); x.fillRect(wx, wy0, 22 * s, wy1 - wy0);
        x.fillStyle = css('teal', 9); x.fillRect(wx + 2 * s, wy0, 7 * s, (wy1 - wy0) / 2);
        x.fillStyle = css(b.wall, 6); x.fillRect(wx + 11 * s - 1, wy0, 2, wy1 - wy0);
      }
    }
    if (doorAt != null) {
      const dh = Math.min(0.62 * wallH, 65) * v;
      x.fillStyle = css(b.door_ramp || 'dirt', 5); x.fillRect(doorAt - 13 * s, ch - dh, 26 * s, dh - 4);
      x.fillStyle = css(b.door_ramp || 'dirt', 3); x.fillRect(doorAt - 13 * s, ch - dh, 26 * s, 3);
      x.fillStyle = css('glow', 13); x.fillRect(doorAt + 7 * s, ch - dh / 2, 3 * s, 3);
    }
    if (b.sign) {
      x.fillStyle = css(b.sign_ramp || 'blood', 6);
      const sw = 130 * s, sx = cw / 2 - sw / 2, sy = 0.08 * ch;
      x.fillRect(sx, sy, sw, 0.12 * ch);
      x.fillStyle = css('glow', 14);
      x.font = `bold ${Math.round(0.09 * ch)}px sans-serif`;
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(b.sign_text || 'MARKET', cw / 2, sy + 0.06 * ch);
    }
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  buildBuilding(b) {
    const r = this.rectOf(b.rect);
    const wallH = b.height * SH;
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    const front = new THREE.MeshLambertMaterial({ map: this.wallTexture(b, w, wallH, b.door != null ? b.door - r.x0 : (w / 2)) });
    const back = new THREE.MeshLambertMaterial({ map: this.wallTexture(b, w, wallH, null) });
    const side = new THREE.MeshLambertMaterial({ map: this.wallTexture(b, d, wallH, null) });
    const roofM = this.mat(b.roof, b.flat ? 7 : 6);
    // BoxGeometry material order: +x, -x, +y, -y, +z (south, front), -z.
    const g = new THREE.BoxGeometry(w, wallH, d);
    const mesh = new THREE.Mesh(g, [side, side, roofM, roofM, front, back]);
    mesh.position.set((r.x0 + r.x1) / 2, wallH / 2, (r.z0 + r.z1) / 2);
    mesh.castShadow = mesh.receiveShadow = true;
    this.group.add(mesh);
    this.rects.push({ x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1, h: wallH + 60 });
    if (b.flat) {
      // Parapet and rooftop units.
      const pm = this.mat(b.roof, 10);
      const t = 4, ph = 6;
      [[r.x0, r.z0, r.x1, r.z0 + t], [r.x0, r.z1 - t, r.x1, r.z1], [r.x0, r.z0, r.x0 + t, r.z1], [r.x1 - t, r.z0, r.x1, r.z1]]
        .forEach(([a, bb, c, dd]) => {
          const p = new THREE.Mesh(new THREE.BoxGeometry(c - a, ph, dd - bb), pm);
          p.position.set((a + c) / 2, wallH + ph / 2, (bb + dd) / 2);
          p.castShadow = true;
          this.group.add(p);
        });
      const um = this.mat('gray', 10);
      for (let i = 0; i < Math.max(1, Math.floor(w / 110)); i++) {
        const u = new THREE.Mesh(new THREE.BoxGeometry(26, 16, 30), um);
        u.position.set(r.x0 + 30 + i * 110 + (i % 2) * 20, wallH + 8, r.z0 + 30 + (i % 3) * 25);
        u.castShadow = true;
        this.group.add(u);
      }
    } else {
      const o = 5, x0 = r.x0 - o, x1 = r.x1 + o, z0 = r.z0 - o, z1 = r.z1 + o;
      const zm = (z0 + z1) / 2, yw = wallH, yr = yw + Math.min(55, 0.45 * (z1 - z0));
      const P = [
        [x0, yw, z1], [x1, yw, z1], [x1, yr, zm], [x0, yw, z1], [x1, yr, zm], [x0, yr, zm],
        [x1, yw, z0], [x0, yw, z0], [x0, yr, zm], [x1, yw, z0], [x0, yr, zm], [x1, yr, zm],
        [x0, yw, z0], [x0, yw, z1], [x0, yr, zm],
        [x1, yw, z1], [x1, yw, z0], [x1, yr, zm],
        // Underside of the eaves.
        [x0, yw, z0], [x1, yw, z0], [x1, yw, z1], [x0, yw, z0], [x1, yw, z1], [x0, yw, z1],
      ];
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(P.flat(), 3));
      geo.computeVertexNormals();
      const cols = [];
      const c1 = this.col(b.roof, 7), c2 = this.col(b.roof, 5), c3 = this.col(b.wall, 9), c4 = this.col(b.roof, 3);
      for (let i = 0; i < P.length; i++) {
        const c = i < 6 ? c1 : i < 12 ? c2 : i < 18 ? c3 : c4;
        cols.push(c.r, c.g, c.b);
      }
      geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      const roof = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
      roof.castShadow = true; roof.receiveShadow = true;
      this.group.add(roof);
    }
  }

  buildTree(t) {
    const [px, py] = t.pos;
    const x = px, z = py * SZ;
    const rr = (t.r || 26) * 1.1, trunkH = (t.trunk || 22) * SH;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(3, 4.5, trunkH + rr * 0.6, 7), this.mat('dirt', 5));
    trunk.position.set(x, (trunkH + rr * 0.6) / 2, z);
    trunk.castShadow = true;
    this.group.add(trunk);
    const ramp = t.ramp || 'foliage';
    const cy = trunkH + rr * 0.75;
    [[0, 0, 0, 1.0, 6], [-0.45, 0.15, 0.2, 0.68, 5], [0.45, 0.1, -0.15, 0.72, 7], [0.1, 0.45, 0.1, 0.62, 8]].forEach(([dx, dy, dz, s, sh]) => {
      const g = new THREE.IcosahedronGeometry(rr * s, 1);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const k = 1 + 0.12 * Math.sin(p.getX(i) * 0.4 + p.getY(i) * 0.7 + px);
        p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.9, p.getZ(i) * k);
      }
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, this.mat(ramp, sh, { flatShading: true }));
      m.position.set(x + dx * rr, cy + dy * rr, z + dz * rr);
      m.castShadow = true; m.receiveShadow = true;
      this.group.add(m);
    });
    this.circles.push({ x, z, r: 6, h: 200 });
  }

  addBox(r, h, material, y0 = 0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(r.x1 - r.x0, h, r.z1 - r.z0), material);
    m.position.set((r.x0 + r.x1) / 2, y0 + h / 2, (r.z0 + r.z1) / 2);
    m.castShadow = m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  buildHedge(hd) {
    const r = this.rectOf(hd.rect), h = (hd.height || 16) * SH * 1.3;
    this.addBox(r, h, this.mat('foliage', 6, { flatShading: true }));
    // A lighter top.
    this.addBox({ x0: r.x0 + 1, z0: r.z0 + 1, x1: r.x1 - 1, z1: r.z1 - 1 }, 3, this.mat('foliage', 8), h);
    this.rects.push(Object.assign({ h }, r));
  }

  buildFence(f) {
    const r = this.rectOf(f.rect), h = (f.height || 20) * SH;
    const ramp = f.ramp || 'sand';
    const horiz = (r.x1 - r.x0) >= (r.z1 - r.z0);
    const mid = horiz ? (r.z0 + r.z1) / 2 : (r.x0 + r.x1) / 2;
    const pm = this.mat(ramp, 11), rm = this.mat(ramp, 7);
    // Two rails and pickets.
    for (const y of [h * 0.3, h * 0.75]) {
      const rr = horiz ? { x0: r.x0, x1: r.x1, z0: mid - 1.5, z1: mid + 1.5 } : { x0: mid - 1.5, x1: mid + 1.5, z0: r.z0, z1: r.z1 };
      this.addBox(rr, 3, rm, y);
    }
    const len = horiz ? r.x1 - r.x0 : r.z1 - r.z0;
    const n = Math.floor(len / 8);
    const g = new THREE.BoxGeometry(horiz ? 5 : 2, h, horiz ? 2 : 5);
    const inst = new THREE.InstancedMesh(g, pm, n);
    const mm = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const a = 4 + i * 8;
      mm.makeTranslation(horiz ? r.x0 + a : mid + 2, h / 2, horiz ? mid + 2 : r.z0 + a);
      inst.setMatrixAt(i, mm);
    }
    inst.castShadow = true;
    this.group.add(inst);
    this.rects.push(Object.assign({ h }, r));
  }

  buildCar(car) {
    const [px, py] = car.pos;            // south west corner
    const [w, d0] = car.size || [70, 34];
    const d = d0 * SZ * 0.75;
    const r = { x0: px, z0: py * SZ - d, x1: px + w, z1: py * SZ };
    const ramp = car.ramp || 'blue';
    const body = this.addBox({ x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1 }, 14, this.mat(ramp, 7), 6);
    const cab = this.addBox({ x0: r.x0 + w * 0.25, z0: r.z0 + 3, x1: r.x1 - w * 0.2, z1: r.z1 - 3 }, 13, this.mat('teal', 4), 20);
    this.addBox({ x0: r.x0 + w * 0.27, z0: r.z0 + 4, x1: r.x1 - w * 0.22, z1: r.z1 - 4 }, 2, this.mat(ramp, 9), 33);
    const wm = this.mat('gray', 2);
    for (const wx of [r.x0 + 14, r.x1 - 14]) for (const wz of [r.z0 + 1, r.z1 - 1]) {
      const wh = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 5, 10).rotateX(Math.PI / 2), wm);
      wh.position.set(wx, 7, wz);
      this.group.add(wh);
    }
    const lm = new THREE.MeshBasicMaterial({ color: this.col('glow', 14) });
    for (const wz of [r.z0 + 6, r.z1 - 6]) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 6), lm);
      l.position.set(r.x0 - 0.5, 15, wz);
      this.group.add(l);
    }
    this.rects.push(Object.assign({ h: 36, car: true }, r));
  }

  buildLamp(l) {
    const [px, py] = l.pos;
    const x = px, z = py * SZ;
    const h = 64 * SH;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.2, h, 6), this.mat('gray', 5));
    post.position.set(x, h / 2, z);
    post.castShadow = true;
    this.group.add(post);
    const head = new THREE.Mesh(new THREE.BoxGeometry(14, 4, 8), new THREE.MeshBasicMaterial({ color: this.col('glow', 14) }));
    head.position.set(x, h, z);
    this.group.add(head);
    this.circles.push({ x, z, r: 3, h: 200 });
  }

  // --- collision --------------------------------------------------------------

  // Push a circle (x, z, r) out of every solid shape. Returns [x, z].
  collide(x, z, r) {
    for (let pass = 0; pass < 2; pass++) {
      for (const b of this.rects) {
        if (x + r <= b.x0 || x - r >= b.x1 || z + r <= b.z0 || z - r >= b.z1) continue;
        const cx = Math.max(b.x0, Math.min(x, b.x1)), cz = Math.max(b.z0, Math.min(z, b.z1));
        let dx = x - cx, dz = z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 > 0 && d2 < r * r) {
          const d = Math.sqrt(d2);
          x = cx + dx / d * r; z = cz + dz / d * r;
        } else if (d2 === 0) {
          // Centre inside: leave by the nearest edge.
          const e = [x - b.x0, b.x1 - x, z - b.z0, b.z1 - z];
          const m = Math.min(...e);
          if (m === e[0]) x = b.x0 - r; else if (m === e[1]) x = b.x1 + r;
          else if (m === e[2]) z = b.z0 - r; else z = b.z1 + r;
        }
      }
      for (const c of this.circles) {
        if (c.dead) continue;
        const dx = x - c.x, dz = z - c.z, rr = r + c.r;
        const d2 = dx * dx + dz * dz;
        if (d2 < rr * rr && d2 > 0) {
          const d = Math.sqrt(d2);
          x = c.x + dx / d * rr; z = c.z + dz / d * rr;
        }
      }
    }
    return [x, z];
  }

  // First solid hit along a ray at height y: returns distance or Infinity.
  raycast(ax, az, dx, dz, max, y = 40) {
    let best = max;
    let hit = null;
    for (const b of this.rects) {
      if (b.h < y) continue;
      const t = rayRect(ax, az, dx, dz, b);
      if (t !== null && t < best) { best = t; hit = b; }
    }
    for (const c of this.circles) {
      if (c.dead || c.h < y) continue;
      const fx = ax - c.x, fz = az - c.z;
      const bq = fx * dx + fz * dz, cq = fx * fx + fz * fz - c.r * c.r;
      const disc = bq * bq - cq;
      if (disc < 0) continue;
      const t = -bq - Math.sqrt(disc);
      if (t >= 0 && t < best) { best = t; hit = c; }
    }
    return { t: best, hit };
  }

  clear(ax, az, bx, bz, y = 40) {
    const dx = bx - ax, dz = bz - az, d = Math.hypot(dx, dz);
    if (d < 1) return true;
    return this.raycast(ax, az, dx / d, dz / d, d, y).t >= d - 0.5;
  }

  solidAt(x, z, r = 0) {
    for (const b of this.rects) if (x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1) return true;
    for (const c of this.circles) if (!c.dead && Math.hypot(x - c.x, z - c.z) < c.r + r) return true;
    return false;
  }

  // Height of whatever is under (x, z), for grenades bouncing on things.
  floorAt(x, z) {
    for (const b of this.rects) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return b.h;
    return 0;
  }
}

function rayRect(ax, az, dx, dz, b) {
  let t0 = 0, t1 = Infinity;
  for (const [o, d, lo, hi] of [[ax, dx, b.x0, b.x1], [az, dz, b.z0, b.z1]]) {
    if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; continue; }
    let u = (lo - o) / d, v = (hi - o) / d;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u); t1 = Math.min(t1, v);
    if (t0 > t1) return null;
  }
  return t0;
}

export function makeBarrel(world, x, z) {
  const m = propMesh(world.data, 'barrel', world.pal, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  m.scale.setScalar(4.5 * SH);
  m.position.set(x, 0, z);
  world.group.add(m);
  const c = { x, z, r: 9, h: 30, mesh: m, barrel: true, hp: 20 };
  world.circles.push(c);
  return c;
}
