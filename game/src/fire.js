// Fire and smoke for explosions, adapted from Killcraft's burn3d.ts.
// Flames are camera-facing point sprites shaded in the fragment shader: a
// flickering tongue of fire whose edge is torn by scrolling noise, white-yellow
// at the core cooling to orange and deep red at the tips. Embers twinkle, a
// soft glow lights what is round the blast, and the smoke above billows,
// lighter on its bulges and darker in its folds. Two draw calls in all.

import * as THREE from 'three';

const CAP = 1600;
const FLAME = 0, EMBER = 1, GLOW = 2, SMOKE = 3;

const VERT = `
  attribute vec4 aColor; attribute float aSize; attribute vec4 aMisc; uniform float scale;
  varying vec4 vColor; varying vec4 vMisc;
  void main() {
    vColor = aColor; vMisc = aMisc;
    gl_PointSize = aSize * scale;   // orthographic: scale is pixels per world unit
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const NOISE = `
  float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
  }`;

// vMisc: x = shape (0 flame, 1 ember, 2 glow), y = seed, z = age 0..1
const FLAME_FRAG = `
  uniform float uTime;
  varying vec4 vColor; varying vec4 vMisc;
  ${NOISE}
  void main() {
    vec2 uv = gl_PointCoord - 0.5; uv.y = -uv.y;
    float seed = vMisc.y, k = vMisc.z;
    if (vMisc.x > 1.5) {
      float g = exp(-dot(uv, uv) * 14.0);
      gl_FragColor = vec4(vColor.rgb * g * vColor.a, 0.0);
      return;
    }
    if (vMisc.x > 0.5) {
      float g = exp(-dot(uv, uv) * 60.0), tw = 0.55 + 0.45 * sin(uTime * 23.0 + seed * 61.0);
      gl_FragColor = vec4(vec3(1.0, 0.62, 0.22) * g * tw * vColor.a * 2.2, 0.0);
      return;
    }
    float t = uTime * 2.2 + seed * 13.0;
    float n = noise(vec2(uv.x * 3.5 + seed * 7.0, uv.y * 3.0 - t * 1.7)) * 0.65
            + noise(vec2(uv.x * 7.5 - seed * 3.0, uv.y * 6.5 - t * 3.1)) * 0.35;
    float up = clamp(uv.y + 0.5, 0.0, 1.0);
    vec2 p = uv;
    p.x += (n - 0.5) * 0.34 * up + sin(t * 1.3 + uv.y * 5.0) * 0.04 * up;
    float wid = mix(0.34, 0.06, smoothstep(-0.25, 0.48, p.y));
    float d = length(vec2(p.x / wid, (p.y + 0.12) / (p.y < -0.12 ? 0.3 : 0.62)));
    float heat = (1.0 - d) * 1.3 - (n - 0.5) * 0.9 - k * 0.3;
    if (heat <= 0.0) discard;
    vec3 c = clamp(vec3(heat * 2.4, heat * 2.4 - 0.75, heat * 2.4 - 1.7), 0.0, 1.0);
    c = mix(c, c * vColor.rgb * 1.6, 0.55);
    float a = smoothstep(0.0, 0.22, heat) * vColor.a;
    gl_FragColor = vec4(c * a * 1.35, a * 0.2);
  }`;

const SMOKE_FRAG = `
  uniform float uTime;
  varying vec4 vColor; varying vec4 vMisc;
  ${NOISE}
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float seed = vMisc.y, r = seed * 6.283;
    vec2 q = mat2(cos(r), -sin(r), sin(r), cos(r)) * uv;
    float n = noise(q * 3.2 + seed * 17.0 + vec2(0.0, uTime * 0.25)) * 0.6 + noise(q * 7.0 - seed * 5.0) * 0.4;
    float d = length(uv) * 2.0 + (n - 0.5) * 0.7;
    float a = smoothstep(1.0, 0.25, d) * vColor.a;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor.rgb * (0.72 + n * 0.55), a);
    #include <colorspace_fragment>
  }`;

export class Fire {
  constructor(scene, scaleUniform) {
    this.uTime = { value: 0 };
    this.scale = scaleUniform;
    this.flames = this.pool(true, 6);
    this.smoke = this.pool(false, 5);
    this.flames.pts.userData.noAO = true;
    this.smoke.pts.userData.noAO = true;
    scene.add(this.smoke.pts, this.flames.pts);
    this.n = 0;
    const F = (k) => new Float32Array(CAP * k);
    this.px = F(1); this.py = F(1); this.pz = F(1); this.vx = F(1); this.vy = F(1); this.vz = F(1);
    this.age = F(1); this.life = F(1); this.base = F(1); this.seed = F(1); this.grow = F(1);
    this.kind = new Uint8Array(CAP);
    this.debt = [];   // burning spots: { x, y, z, r, t, dur, acc }
  }

  pool(flames, order) {
    const pos = new Float32Array(CAP * 3), col = new Float32Array(CAP * 4), size = new Float32Array(CAP), misc = new Float32Array(CAP * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aMisc', new THREE.BufferAttribute(misc, 4).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: flames ? FLAME_FRAG : SMOKE_FRAG,
      uniforms: { scale: this.scale, uTime: this.uTime }, transparent: true, depthWrite: false,
      ...(flames ? { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } : { blending: THREE.NormalBlending }),
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    pts.renderOrder = order;
    return { pts, pos, col, size, misc };
  }

  // Velocities in world units per second; size in world units.
  emit(k, x, y, z, s, vx = 0, vy = 0, vz = 0, life = 1, grow = 0) {
    if (this.n >= CAP) return;
    const i = this.n++;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.age[i] = 0; this.life[i] = life; this.seed[i] = Math.random();
    this.base[i] = s; this.grow[i] = grow; this.kind[i] = k;
  }

  // A grenade or barrel blast: a ball of rolling flame, embers, a flash of
  // glow, then black smoke climbing and spreading, with a few flames lingering.
  explosion(x, z) {
    const r = Math.random;
    this.emit(GLOW, x, 18, z, 260, 0, 0, 0, 0.35);
    this.emit(GLOW, x, 10, z, 150, 0, 0, 0, 0.6);
    for (let i = 0; i < 120; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()), sp = 40 + r() * 140;
      this.emit(FLAME, x + Math.cos(a) * d * 26, 4 + r() * 26, z + Math.sin(a) * d * 26, 40 + r() * 44,
        Math.cos(a) * sp, 60 + r() * 170, Math.sin(a) * sp, 0.35 + r() * 0.45);
    }
    for (let i = 0; i < 40; i++) {
      const a = r() * Math.PI * 2, sp = 80 + r() * 260;
      this.emit(EMBER, x, 10, z, 5, Math.cos(a) * sp, 120 + r() * 260, Math.sin(a) * sp, 0.8 + r() * 1.2);
    }
    for (let i = 0; i < 34; i++) {
      const a = r() * Math.PI * 2, sp = 10 + r() * 60, k = 0.06 + r() * 0.08;
      this.emit(SMOKE, x + Math.cos(a) * 14, 16 + r() * 30, z + Math.sin(a) * 14, 40 + r() * 30,
        Math.cos(a) * sp, 40 + r() * 70, Math.sin(a) * sp, 2.4 + r() * 2.2, 60 + r() * 50);
      this.kind[this.n - 1] = SMOKE;
      this.smokeTone(this.n - 1, k);
    }
    // Dust kicked up round the ground.
    for (let i = 0; i < 16; i++) {
      const a = r() * Math.PI * 2, sp = 90 + r() * 120;
      this.emit(SMOKE, x, 4, z, 24 + r() * 16, Math.cos(a) * sp, 8 + r() * 14, Math.sin(a) * sp, 1.4 + r(), 40);
      this.smokeTone(this.n - 1, 0.42 + r() * 0.1, true);
    }
    this.debt.push({ x, z, t: 0, dur: 2.2, acc: 0 });
  }

  smokeTone(i, k, dust = false) {
    this.tone = this.tone || new Float32Array(CAP * 3);
    this.tone[i * 3] = k * (dust ? 1.0 : 1); this.tone[i * 3 + 1] = k * (dust ? 0.93 : 0.97); this.tone[i * 3 + 2] = k * (dust ? 0.82 : 0.95);
  }

  update(dt) {
    this.uTime.value += dt;
    const r = Math.random;
    // Lingering flames where a blast went off.
    this.debt = this.debt.filter(b => {
      b.t += dt;
      const heat = 1 - b.t / b.dur;
      if (heat <= 0) return false;
      b.acc += dt * 40 * heat;
      while (b.acc >= 1) {
        b.acc -= 1;
        const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 20;
        this.emit(FLAME, b.x + Math.cos(a) * d, 2, b.z + Math.sin(a) * d, (14 + r() * 16) * (0.4 + heat), 0, 50 + r() * 50, 0, 0.4 + r() * 0.3);
        if (r() < 0.3) { this.emit(SMOKE, b.x + Math.cos(a) * d, 20, b.z + Math.sin(a) * d, 26, 6, 40 + r() * 30, 3, 2 + r(), 40); this.smokeTone(this.n - 1, 0.08); }
      }
      return true;
    });
    if (!this.tone) this.tone = new Float32Array(CAP * 3);
    const F = this.flames, S = this.smoke;
    let nf = 0, ns = 0, w = 0;
    for (let i = 0; i < this.n; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) continue;
      const k = this.kind[i];
      const drag = k === SMOKE ? 1.1 : k === EMBER ? 0.3 : 2.2;
      const dr = Math.max(0, 1 - drag * dt);
      this.vx[i] *= dr; this.vz[i] *= dr;
      if (k === EMBER) this.vy[i] -= 300 * dt;
      else if (k === FLAME) this.vy[i] = this.vy[i] * dr + 30 * dt;
      else if (k === SMOKE) this.vy[i] *= Math.max(0, 1 - 0.5 * dt);
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      if (this.py[i] < 1) { this.py[i] = 1; this.vy[i] = Math.abs(this.vy[i]) * 0.2; }
      // Compact the arrays as we go.
      if (w !== i) {
        for (const a of [this.px, this.py, this.pz, this.vx, this.vy, this.vz, this.age, this.life, this.base, this.seed, this.grow, this.kind]) a[w] = a[i];
        this.tone[w * 3] = this.tone[i * 3]; this.tone[w * 3 + 1] = this.tone[i * 3 + 1]; this.tone[w * 3 + 2] = this.tone[i * 3 + 2];
      }
      const t = this.age[w] / this.life[w];
      const P = k === SMOKE ? S : F, n = k === SMOKE ? ns++ : nf++;
      P.pos[n * 3] = this.px[w]; P.pos[n * 3 + 1] = this.py[w]; P.pos[n * 3 + 2] = this.pz[w];
      if (k === SMOKE) {
        // Lit orange from below while young, then grey and fading.
        const hot = Math.max(0, 1 - t * 4);
        P.col[n * 4] = this.tone[w * 3] + hot * 0.5; P.col[n * 4 + 1] = this.tone[w * 3 + 1] + hot * 0.22; P.col[n * 4 + 2] = this.tone[w * 3 + 2] + hot * 0.04;
        P.col[n * 4 + 3] = Math.min(1, t * 8) * (1 - t) * 0.8;
        P.size[n] = this.base[w] + this.grow[w] * Math.sqrt(t);
      } else {
        P.col[n * 4] = 1; P.col[n * 4 + 1] = 0.62; P.col[n * 4 + 2] = 0.3;
        P.col[n * 4 + 3] = k === GLOW ? (1 - t) * 1.4 : Math.min(1, (1 - t) * 2.5);
        P.size[n] = k === FLAME ? this.base[w] * (0.7 + 0.5 * Math.sin(Math.min(1, t) * Math.PI)) : this.base[w];
      }
      P.misc[n * 4] = k === SMOKE ? 0 : k; P.misc[n * 4 + 1] = this.seed[w]; P.misc[n * 4 + 2] = t;
      w++;
    }
    this.n = w;
    for (const [P, n] of [[F, nf], [S, ns]]) {
      const g = P.pts.geometry;
      g.setDrawRange(0, n);
      for (const a of ['position', 'aColor', 'aSize', 'aMisc']) g.attributes[a].needsUpdate = true;
    }
  }
}
