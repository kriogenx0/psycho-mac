// The level, as the classic game has it:
//  - the look: the same 3D scene the classic level art is rendered from
//    (tools/forge/scene.py), drawn live, over the same painted ground;
//  - the rules: the level's terrain attribute map (height, not walkable),
//    which is what the classic engine uses for movement, bullets and grenades.
//
// World units: x = plan x, z = plan y * sqrt(2) (the realm's z), y up.
// Terrain heights are stored in units of 4 plan pixels; a plan pixel of
// height is sqrt(2) world units, as in scene.py.

import * as THREE from 'three';
import { SZ, SH } from './consts.js';

const GLOW = new Set(['lamp']);

export class World {
  constructor(scene, data, plan, assets) {
    this.scene = scene;
    this.data = data;
    this.plan = plan;
    const [W, H] = plan.size;
    this.W = W; this.H = H; this.D = H * SZ;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.objects = [];   // meshes by scene object id
    this.buildGround(assets.ground);
    this.buildScene(assets.sceneBuf, plan.scene);
    this.readTerrain(assets.terrain);
  }

  buildGround(tex) {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const g = new THREE.PlaneGeometry(this.W, this.D).rotateX(-Math.PI / 2).translate(this.W / 2, 0, this.D / 2);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex }));
    m.receiveShadow = true;
    this.group.add(m);
    const out = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0x2c3a22 }));
    out.position.set(this.W / 2, -0.5, this.D / 2);
    this.group.add(out);
  }

  buildScene(buf, meta) {
    const n = meta.tris;
    let o = 0;
    const V = new Float32Array(buf, o, n * 9); o += n * 9 * 4;
    const N = new Float32Array(buf, o, n * 9); o += n * 9 * 4;
    const C = new Uint8Array(buf, o, n * 3); o += n * 3;
    const M = new Uint8Array(buf, o, n); o += n;
    const G = new Uint8Array(buf, o, n); o += n;
    const O = new Uint16Array(buf.slice(o, o + n * 2));
    // Split by scene object so each can fade when it hides the player.
    const byObj = new Map();
    for (let t = 0; t < n; t++) {
      let a = byObj.get(O[t]);
      if (!a) byObj.set(O[t], a = []);
      a.push(t);
    }
    const mats = meta.mats;
    const col = new THREE.Color();
    for (const [oid, tris] of byObj) {
      const k = tris.length * 9;
      const pos = new Float32Array(k), nrm = new Float32Array(k), cc = new Float32Array(k), em = new Float32Array(k);
      tris.forEach((t, i) => {
        pos.set(V.subarray(t * 9, t * 9 + 9), i * 9);
        nrm.set(N.subarray(t * 9, t * 9 + 9), i * 9);
        col.setRGB(C[t * 3] / 255, C[t * 3 + 1] / 255, C[t * 3 + 2] / 255, THREE.SRGBColorSpace);
        const mat = mats[M[t]];
        // A little variation so flat surfaces read as materials.
        let k2 = 1;
        if (mat === 'siding' || mat === 'shingle' || mat === 'brick') k2 = 0.94 + 0.12 * fract(Math.sin(t * 12.9898) * 43758.5);
        const glow = GLOW.has(mat) ? 1 : 0;
        for (let v = 0; v < 3; v++) {
          cc[i * 9 + v * 3] = col.r * k2; cc[i * 9 + v * 3 + 1] = col.g * k2; cc[i * 9 + v * 3 + 2] = col.b * k2;
          em[i * 9 + v * 3] = glow; em[i * 9 + v * 3 + 1] = glow * 0.9; em[i * 9 + v * 3 + 2] = glow * 0.6;
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
      const group = meta.objects[oid] ? meta.objects[oid].group : 'none';
      const anyGlow = tris.some(t => GLOW.has(mats[M[t]]));
      const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide,
        emissive: anyGlow ? 0xfff0b0 : 0x000000, emissiveIntensity: anyGlow ? 0.0 : 0 });
      if (anyGlow) {
        // Only the lamp heads glow: tint by a per-vertex flag.
        g.setAttribute('glow', new THREE.BufferAttribute(em, 3));
        material.onBeforeCompile = (sh) => {
          sh.vertexShader = sh.vertexShader.replace('#include <color_pars_vertex>', '#include <color_pars_vertex>\nattribute vec3 glow; varying vec3 vGlow;')
            .replace('#include <color_vertex>', '#include <color_vertex>\nvGlow = glow;');
          sh.fragmentShader = sh.fragmentShader.replace('#include <color_pars_fragment>', '#include <color_pars_fragment>\nvarying vec3 vGlow;')
            .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow * 1.2;');
        };
      }
      const mesh = new THREE.Mesh(g, material);
      mesh.castShadow = group !== 'border';
      mesh.receiveShadow = true;
      mesh.userData.group = group;
      mesh.userData.front = meta.objects[oid] ? meta.objects[oid].front : 0;
      this.group.add(mesh);
      this.objects.push(mesh);
    }
  }

  readTerrain(img) {
    const cv = document.createElement('canvas');
    cv.width = this.W; cv.height = this.H;
    const x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, this.W, this.H).data;
    this.hgt = new Uint8Array(this.W * this.H);
    this.flags = new Uint8Array(this.W * this.H);
    for (let i = 0, j = 0; i < this.hgt.length; i++, j += 4) { this.hgt[i] = d[j]; this.flags[i] = d[j + 1]; }
  }

  // --- terrain queries (CRealm::GetHeight / GetFloorAttribute) -------------------

  cell(x, z) {
    const px = Math.floor(x), py = Math.floor(z / SZ);
    if (px < 0 || py < 0 || px >= this.W || py >= this.H) return -1;
    return py * this.W + px;
  }

  // Terrain height in world units at (x, z); outside the map counts as a wall.
  heightAt(x, z) {
    const c = this.cell(x, z);
    return c < 0 ? 1e4 : this.hgt[c] * 4 * SH;
  }

  walkable(x, z) {
    const c = this.cell(x, z);
    return c >= 0 && (this.flags[c] & 1) === 0;
  }

  // CRealm::IsPathClear for a traverser at height y: steps along the line and
  // fails where the terrain rises above y + stepUp.
  pathClear(x0, y0, z0, x1, z1, crawl = 3, stepUp = 0) {
    const dx = x1 - x0, dz = z1 - z0, d = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(d / crawl));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      if (this.heightAt(x0 + dx * t, z0 + dz * t) > y0 + stepUp) return false;
    }
    return true;
  }

  // Same, but returns how far along a ray (angle in engine degrees) is clear.
  clearDistance(x0, y0, z0, rotDeg, range, crawl = 3) {
    const a = rotDeg * Math.PI / 180, dx = Math.cos(a), dz = -Math.sin(a);
    for (let s = crawl; s <= range; s += crawl) {
      if (this.heightAt(x0 + dx * s, z0 + dz * s) > y0) return s - crawl;
    }
    return range;
  }

  // A person can stand at (x, z): walkable and not above its step-up.
  canStand(x, z, y = 0, stepUp = 10) {
    return this.walkable(x, z) && this.heightAt(x, z) <= y + stepUp;
  }
}

function fract(x) { return x - Math.floor(x); }

export function loadImage(url) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('could not load ' + url));
    im.src = url;
  });
}
