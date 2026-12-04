// Effects: particles (blood, sparks, smoke, debris), ground decals, tracers,
// muzzle flashes and explosions.

import * as THREE from 'three';

const MAX_P = 1500;

export class FX {
  constructor(scene) {
    this.scene = scene;
    // Particles: one Points cloud.
    this.p = [];
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX_P * 3);
    this.colr = new Float32Array(MAX_P * 3);
    this.size = new Float32Array(MAX_P);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.colr, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 1 } },
      vertexShader: `
        attribute float size; attribute vec3 color; varying vec3 vC;
        uniform float scale;
        void main() {
          vC = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale;   // orthographic view: scale is pixels per world unit
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vC;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          if (dot(d, d) > 0.25) discard;
          gl_FragColor = vec4(vC, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.pmat = mat;
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);

    // Decals.
    this.decals = [];
    this.decalGeo = new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2);
    this.bloodMat = new THREE.MeshBasicMaterial({ color: 0x5a0606, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.scorchMat = new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });

    // Tracers.
    this.tracers = [];
    this.tracerMat = new THREE.LineBasicMaterial({ color: 0xffe9a0, transparent: true, opacity: 0.9 });

    // Flashes: a few pooled point lights.
    this.lights = [];
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xffc070, 0, 260, 1.6);
      l.userData.t = 0;
      scene.add(l);
      this.lights.push(l);
    }
    this.fireballs = [];
    this.fireGeo = new THREE.IcosahedronGeometry(1, 2);
    this.shake = 0;
  }

  setScale(s) { this.pmat.uniforms.scale.value = s; }

  spawn(x, y, z, vx, vy, vz, color, size, life, opts = {}) {
    if (this.p.length >= MAX_P) this.p.shift();
    this.p.push({ x, y, z, vx, vy, vz, c: color, s: size, life, t: 0, g: opts.g ?? 600, drag: opts.drag ?? 0.2, grow: opts.grow || 0, blood: !!opts.blood, bounce: !!opts.bounce });
  }

  blood(x, y, z, dx, dz, n = 14) {
    for (let i = 0; i < n; i++) {
      const sp = 40 + Math.random() * 160;
      this.spawn(x, y, z, dx * sp + (Math.random() - 0.5) * 90, 40 + Math.random() * 120, dz * sp + (Math.random() - 0.5) * 90,
        [0.45 + Math.random() * 0.25, 0.02, 0.02], 3 + Math.random() * 4, 0.9 + Math.random() * 0.5, { blood: true });
    }
  }

  sparks(x, y, z, n = 6) {
    for (let i = 0; i < n; i++) {
      this.spawn(x, y, z, (Math.random() - 0.5) * 260, Math.random() * 200, (Math.random() - 0.5) * 260,
        [1, 0.8 + Math.random() * 0.2, 0.4], 2.2, 0.15 + Math.random() * 0.2, { g: 400 });
    }
    for (let i = 0; i < 2; i++) this.spawn(x, y, z, (Math.random() - 0.5) * 30, 20 + Math.random() * 20, (Math.random() - 0.5) * 30, [0.55, 0.55, 0.52], 7, 0.6, { g: -10, grow: 14 });
  }

  decal(x, z, r, mat) {
    const m = new THREE.Mesh(this.decalGeo, mat);
    m.position.set(x, 0.3 + this.decals.length * 0.002 % 0.2, z);
    m.scale.set(r, 1, r * (0.8 + Math.random() * 0.4));
    m.rotation.y = Math.random() * Math.PI;
    this.scene.add(m);
    this.decals.push(m);
    if (this.decals.length > 160) { const o = this.decals.shift(); this.scene.remove(o); }
    return m;
  }

  bloodPool(x, z, r = 14) { const m = this.decal(x, z, 2, this.bloodMat); m.userData.grow = r; }

  tracer(ax, ay, az, bx, by, bz) {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(ax, ay, az), new THREE.Vector3(bx, by, bz)]);
    const l = new THREE.Line(g, this.tracerMat);
    l.userData.t = 0;
    this.scene.add(l);
    this.tracers.push(l);
  }

  flash(x, y, z, intensity = 2.5, dur = 0.06, color = 0xffc070) {
    const l = this.lights.reduce((a, b) => (a.intensity < b.intensity ? a : b));
    l.position.set(x, y, z);
    l.color.setHex(color);
    l.userData.i0 = intensity * 4000;
    l.userData.dur = dur;
    l.userData.t = 0;
    l.intensity = l.userData.i0;
  }

  explosion(x, z) {
    this.flash(x, 50, z, 12, 0.5, 0xff9a40);
    this.shake = Math.max(this.shake, 14);
    const fb = new THREE.Mesh(this.fireGeo, new THREE.MeshBasicMaterial({ color: 0xffb040, transparent: true, opacity: 1, depthWrite: false }));
    fb.position.set(x, 30, z);
    fb.userData.t = 0;
    this.scene.add(fb);
    this.fireballs.push(fb);
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * Math.PI * 2, sp = 80 + Math.random() * 320;
      this.spawn(x, 12, z, Math.cos(a) * sp, 120 + Math.random() * 380, Math.sin(a) * sp,
        [1, 0.45 + Math.random() * 0.4, 0.1], 4 + Math.random() * 5, 0.4 + Math.random() * 0.5, { g: 500 });
    }
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2, sp = 20 + Math.random() * 70;
      const k = 0.15 + Math.random() * 0.15;
      this.spawn(x, 20 + Math.random() * 30, z, Math.cos(a) * sp, 30 + Math.random() * 60, Math.sin(a) * sp,
        [k, k, k], 18 + Math.random() * 20, 1.6 + Math.random() * 1.2, { g: -20, grow: 30, drag: 1.2 });
    }
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2, sp = 100 + Math.random() * 250;
      this.spawn(x, 10, z, Math.cos(a) * sp, 200 + Math.random() * 300, Math.sin(a) * sp, [0.2, 0.18, 0.15], 3.5, 1.5, { g: 900, bounce: true });
    }
    this.decal(x, z, 38, this.scorchMat);
  }

  update(dt) {
    let n = 0;
    const keep = [];
    for (const q of this.p) {
      q.t += dt;
      if (q.t >= q.life) {
        if (q.blood && Math.random() < 0.35) this.decal(q.x, q.z, 2 + Math.random() * 3, this.bloodMat);
        continue;
      }
      q.vy -= q.g * dt;
      const dr = Math.max(0, 1 - q.drag * dt);
      q.vx *= dr; q.vz *= dr;
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      if (q.y < 0.5) {
        if (q.blood) { if (Math.random() < 0.5) this.decal(q.x, q.z, 2 + Math.random() * 3, this.bloodMat); continue; }
        if (q.bounce) { q.y = 0.5; q.vy *= -0.3; q.vx *= 0.6; q.vz *= 0.6; } else { q.y = 0.5; q.vy = 0; }
      }
      keep.push(q);
      const fade = 1 - q.t / q.life;
      const i3 = n * 3;
      this.pos[i3] = q.x; this.pos[i3 + 1] = q.y; this.pos[i3 + 2] = q.z;
      const k = q.grow ? Math.min(1, fade * 1.5) : 1;
      this.colr[i3] = q.c[0] * k; this.colr[i3 + 1] = q.c[1] * k; this.colr[i3 + 2] = q.c[2] * k;
      this.size[n] = q.s + q.grow * (q.t / q.life);
      n++;
    }
    this.p = keep;
    const g = this.points.geometry;
    g.setDrawRange(0, n);
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    g.attributes.size.needsUpdate = true;

    for (const m of this.decals) if (m.userData.grow && m.scale.x < m.userData.grow) {
      m.scale.x += dt * 6; m.scale.z += dt * 6;
    }
    this.tracers = this.tracers.filter(l => {
      l.userData.t += dt;
      if (l.userData.t > 0.05) { this.scene.remove(l); l.geometry.dispose(); return false; }
      return true;
    });
    for (const l of this.lights) {
      if (l.intensity <= 0) continue;
      l.userData.t += dt;
      const k = 1 - l.userData.t / l.userData.dur;
      l.intensity = k > 0 ? l.userData.i0 * k : 0;
    }
    this.fireballs = this.fireballs.filter(f => {
      f.userData.t += dt;
      const t = f.userData.t;
      f.scale.setScalar(20 + 90 * Math.sqrt(t));
      f.material.opacity = Math.max(0, 1 - t / 0.45);
      f.material.color.setRGB(1, 0.7 - t, 0.3 - t * 0.6);
      if (t > 0.45) { this.scene.remove(f); f.material.dispose(); return false; }
      return true;
    });
    this.shake = Math.max(0, this.shake - dt * 40);
  }
}
