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
import { sceneMaterial, leafMaterial, surfaceUV, detailSet, addWorldPos, GRIME_FRAG } from './materials.js';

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
    this.blockers = [];  // vehicles parked across the road
    this.assets = assets;
    this.buildGround(assets.ground, assets.groundN, assets.groundR);
    this.buildScene(assets.sceneBuf, plan.scene);
    this.readTerrain(assets.terrain);
  }

  buildGround(tex, nrm, rgh) {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0 });
    if (nrm) { nrm.anisotropy = 8; mat.normalMap = nrm; mat.normalScale.set(1.4, 1.4); }
    if (rgh) { rgh.anisotropy = 8; mat.roughnessMap = rgh; }
    const g = new THREE.PlaneGeometry(this.W, this.D).rotateX(-Math.PI / 2).translate(this.W / 2, 0, this.D / 2);
    // Dirt and wear across the ground in big soft patches.
    mat.onBeforeCompile = (sh) => {
      addWorldPos(sh);
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>' + GRIME_FRAG);
    };
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    this.group.add(m);
    // Beyond the map: lawn that carries on out of view (detail-textured).
    const set = detailSet('stucco');
    const outMat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.20, 0.30, 0.12, THREE.SRGBColorSpace),
      normalMap: set.normalMap, roughness: 0.95 });
    const og = new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2);
    const uv = og.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 150, uv.getY(i) * 150);
    const out = new THREE.Mesh(og, outMat);
    out.position.set(this.W / 2, -0.6, this.D / 2);
    out.receiveShadow = true;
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
    const matCache = this.matCache = new Map();
    const getMat = (name) => {
      if (!matCache.has(name)) {
        let m = sceneMaterial(name, { side: THREE.DoubleSide });
        if (name === 'sign' && this.assets.signs && this.assets.signs[0]) {
          const t = this.assets.signs[0]; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
          m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, metalness: 0, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.15 });
          m.userData.tile = 1;
          m.userData.sign = true;
        }
        matCache.set(name, m);
      }
      return matCache.get(name);
    };
    for (const [oid, tris] of byObj) {
      // Group this object's triangles by material.
      const byMat = new Map();
      for (const t of tris) {
        const mn = mats[M[t]];
        let a = byMat.get(mn);
        if (!a) byMat.set(mn, a = []);
        a.push(t);
      }
      const total = tris.length * 9;
      const pos = new Float32Array(total), nrm = new Float32Array(total), cc = new Float32Array(total);
      const uv = new Float32Array(tris.length * 6);
      const g = new THREE.BufferGeometry();
      const materials = [];
      let at = 0;
      for (const [mn, list] of byMat) {
        const start = at;
        const m = getMat(mn);
        for (const t of list) {
          pos.set(V.subarray(t * 9, t * 9 + 9), at * 9);
          nrm.set(N.subarray(t * 9, t * 9 + 9), at * 9);
          col.setRGB(C[t * 3] / 255, C[t * 3 + 1] / 255, C[t * 3 + 2] / 255, THREE.SRGBColorSpace);
          // Small per-face variation so repeated elements differ.
          const k2 = 0.95 + 0.1 * fract(Math.sin(t * 12.9898) * 43758.5);
          for (let v = 0; v < 3; v++) {
            cc[at * 9 + v * 3] = col.r * k2; cc[at * 9 + v * 3 + 1] = col.g * k2; cc[at * 9 + v * 3 + 2] = col.b * k2;
          }
          at++;
        }
        const sub = pos.subarray(start * 9, at * 9);
        if (m.userData.sign) {
          // Map the sign picture over the face's own bounds.
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
          for (let i = 0; i < sub.length; i += 3) { x0 = Math.min(x0, sub[i]); x1 = Math.max(x1, sub[i]); y0 = Math.min(y0, sub[i + 1]); y1 = Math.max(y1, sub[i + 1]); }
          for (let i = 0, k = start * 6; i < sub.length; i += 3, k += 2) { uv[k] = (sub[i] - x0) / (x1 - x0); uv[k + 1] = (sub[i + 1] - y0) / (y1 - y0); }
        } else {
          surfaceUV(sub, null, m.userData.tile || 40, uv, start * 6);
        }
        g.addGroup(start * 3, (at - start) * 3, materials.length);
        materials.push(m);
      }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      const group = meta.objects[oid] ? meta.objects[oid].group : 'none';
      const mesh = new THREE.Mesh(g, materials);
      mesh.castShadow = group !== 'border';
      mesh.receiveShadow = true;
      mesh.userData.group = group;
      mesh.userData.front = meta.objects[oid] ? meta.objects[oid].front : 0;
      this.group.add(mesh);
      this.objects.push(mesh);
      // Street lamp heads: where the lamp light comes from.
      if (group === 'lamp' && byMat.has('lamp')) {
        const c = new THREE.Vector3(); let k = 0;
        for (const t of byMat.get('lamp')) for (let v = 0; v < 3; v++) { c.x += V[t * 9 + v * 3]; c.y += V[t * 9 + v * 3 + 1]; c.z += V[t * 9 + v * 3 + 2]; k++; }
        (this.lamps || (this.lamps = [])).push(c.divideScalar(k));
      }
      if (byMat.has('leaf')) this.addLeafCards(mesh, byMat.get('leaf').length, g, materials.indexOf(getMat('leaf')));
    }
  }

  // Vehicles that drive in (police, ambulance): built like the level scene,
  // each centred on its own origin, front to +x, wheels on y = 0.
  buildVehicles(buf, meta) {
    const keepG = this.group, keepO = this.objects;
    this.group = new THREE.Group(); this.objects = [];
    this.buildScene(buf, meta);
    const cars = this.objects.filter(m => m.userData.group === 'car');
    this.group = keepG; this.objects = keepO;
    const out = {};
    cars.forEach((m, i) => {
      const g = m.geometry;
      g.computeBoundingBox();
      const b = g.boundingBox, c = new THREE.Vector3();
      b.getCenter(c);
      g.translate(-c.x, -b.min.y, -c.z);
      g.computeBoundingBox();
      m.userData.half = [(b.max.x - b.min.x) / 2, (b.max.z - b.min.z) / 2];
      out[meta.kinds[i]] = m;
    });
    return out;
  }

  // Moving obstacles (vehicles): oriented boxes {x, z, rot (deg), hx, hz, h}.
  blockedAt(x, z, y = 0) {
    for (const b of this.blockers) {
      if (y > b.h) continue;
      const a = b.rot * Math.PI / 180, dx = x - b.x, dz = z - b.z;
      const u = dx * Math.cos(a) - dz * Math.sin(a), v = dx * Math.sin(a) + dz * Math.cos(a);
      if (Math.abs(u) < b.hx && Math.abs(v) < b.hz) return true;
    }
    return false;
  }

  // Foliage: cover leafy shapes with many small alpha-cut leaf cards, and
  // darken the shape underneath so it reads as the shade inside the crown.
  addLeafCards(mesh, nTris, g, mi) {
    const grp = g.groups[mi];
    const pos = g.attributes.position.array, nrm = g.attributes.normal.array, cc = g.attributes.color.array;
    const s0 = grp.start / 3, s1 = s0 + grp.count / 3;
    let area = 0;
    const areas = [];
    for (let t = s0; t < s1; t++) {
      const o = t * 9;
      const ax = pos[o + 3] - pos[o], ay = pos[o + 4] - pos[o + 1], az = pos[o + 5] - pos[o + 2];
      const bx = pos[o + 6] - pos[o], by = pos[o + 7] - pos[o + 1], bz = pos[o + 8] - pos[o + 2];
      area += 0.5 * Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
      areas.push(area);
    }
    const count = Math.min(6000, Math.max(30, Math.round(area / 22)));
    if (!this.leafGeo) this.leafGeo = new THREE.PlaneGeometry(1, 1);
    if (!this.leafMat) this.leafMat = leafMaterial();
    const inst = new THREE.InstancedMesh(this.leafGeo, this.leafMat, count);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), n = new THREE.Vector3();
    const sc = new THREE.Vector3(), up = new THREE.Vector3(0, 0, 1), c = new THREE.Color();
    let seed = (mesh.id * 7919) % 2147483647 || 1;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < count; i++) {
      const r = rnd() * area;
      let lo = 0, hi = areas.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (areas[mid] < r) lo = mid + 1; else hi = mid; }
      const t = s0 + lo, o = t * 9;
      let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const w = 1 - u - v;
      p.set(pos[o] * w + pos[o + 3] * u + pos[o + 6] * v, pos[o + 1] * w + pos[o + 4] * u + pos[o + 7] * v, pos[o + 2] * w + pos[o + 5] * u + pos[o + 8] * v);
      n.set(nrm[o] * w + nrm[o + 3] * u + nrm[o + 6] * v, nrm[o + 1] * w + nrm[o + 4] * u + nrm[o + 7] * v, nrm[o + 2] * w + nrm[o + 5] * u + nrm[o + 8] * v).normalize();
      // Face mostly outwards, tilted randomly.
      n.x += (rnd() - 0.5) * 1.2; n.y += (rnd() - 0.5) * 1.2 + 0.25; n.z += (rnd() - 0.5) * 1.2; n.normalize();
      q.setFromUnitVectors(up, n);
      const spin = new THREE.Quaternion().setFromAxisAngle(up, rnd() * Math.PI * 2);
      q.multiply(spin);
      const size = 9 + rnd() * 8;
      p.addScaledVector(n, (rnd() - 0.3) * 3);
      m4.compose(p, q, sc.set(size, size, size));
      inst.setMatrixAt(i, m4);
      const k = 0.7 + rnd() * 0.5;
      c.setRGB(cc[o] * 1.25 * k, cc[o + 1] * 1.2 * k, cc[o + 2] * 1.1 * k);
      inst.setColorAt(i, c);
    }
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.userData.noAO = true;
    inst.userData.group = mesh.userData.group;
    mesh.add(inst);
    // The shape itself becomes the dark inside of the foliage.
    for (let t = s0; t < s1; t++) for (let k = 0; k < 9; k++) cc[t * 9 + k] *= 0.6;
    g.attributes.color.needsUpdate = true;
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
      if (this.heightAt(x0 + dx * s, z0 + dz * s) > y0 || (this.blockers.length && this.blockedAt(x0 + dx * s, z0 + dz * s, y0))) return s - crawl;
    }
    return range;
  }

  // A person can stand at (x, z): walkable and not above its step-up.
  canStand(x, z, y = 0, stepUp = 10) {
    return this.walkable(x, z) && this.heightAt(x, z) <= y + stepUp && !(this.blockers.length && this.blockedAt(x, z, y));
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
