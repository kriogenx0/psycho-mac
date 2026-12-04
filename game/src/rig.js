// People: the forge's smooth skinned bodies (tools/forge/body.py), the same
// models the classic game renders, posed from the same clips
// (tools/forge/humans.py CLIPS). Each clip is a list of poses (Euler angles
// per joint in degrees, applied z then y then x); frames are interpolated.
// Weapons and pickups are the forge's box props.

import * as THREE from 'three';
import { UNIT } from './consts.js';

const QUADS = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]];
const D2R = Math.PI / 180;
const geoCache = new Map();
let bodyMat = null, propMat = null, _pal = null;
export function setPalette(pal) { _pal = pal; }

export function boxesGeometry(corners, colors, pal) {
  const pos = [], col = [];
  corners.forEach((v, b) => {
    const c = pal[colors[b]];
    for (const [a, bb, cc, d] of QUADS) {
      for (const k of [a, bb, cc, a, cc, d]) { pos.push(v[k][0], v[k][1], v[k][2]); col.push(c.r, c.g, c.b); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export function propCorners(boxes) {
  return boxes.map(({ lo, hi, taper }) => {
    const [x0, y0, z0] = lo, [x1, y1, z1] = hi;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const p = (x, y, z) => (y === y0 && taper !== 1) ? [cx + (x - cx) * taper, y, cz + (z - cz) * taper] : [x, y, z];
    return [p(x0, y0, z0), p(x1, y0, z0), p(x1, y1, z0), p(x0, y1, z0), p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)];
  });
}

export function propMesh(data, name, pal) {
  if (!propMat) propMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const key = 'prop:' + name;
  let g = geoCache.get(key);
  if (!g) {
    const boxes = name === 'barrel' ? data.barrel : data.props[name];
    if (!boxes) return null;
    g = boxesGeometry(propCorners(boxes), boxes.map(b => b.c), pal || _pal);
    geoCache.set(key, g);
  }
  const m = new THREE.Mesh(g, propMat);
  m.castShadow = true;
  return m;
}

// Weapon resource per classic weapon class (CDoofus::ms_awdWeapons).
export const WEAPON_PROP = {
  CMachineGunID: 'machinegun', CPistolID: 'pistol', CShotGunID: 'shotgun', CUziID: 'uzi',
  CAutoRifleID: 'autorifle', CSmallPistolID: 'pistol', CAssaultWeaponID: 'spraygun',
  CGrenadeID: null, CRocketID: 'launcher', CHeatseekerID: 'launcher', CNapalmID: 'napalmer',
  CFirestreamID: 'flmthrower', CDoubleBarrelID: 'shotgun',
};

function bodyGeometry(body, scheme, pal) {
  const n = body.tris.length * 3;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  let v = 0;
  body.tris.forEach((t, ti) => {
    const c = pal[scheme[body.matNames[body.mats[ti]]] || 1];
    for (const idx of t) {
      const p = body.rest[idx];
      pos[v * 3] = p[0]; pos[v * 3 + 1] = p[1]; pos[v * 3 + 2] = p[2];
      col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b;
      body.weights[idx].forEach(([j, w], k) => { si[v * 4 + k] = j + 1; sw[v * 4 + k] = w; });
      v++;
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.computeVertexNormals();
  return g;
}

const _eu = new THREE.Euler();
const _m = new THREE.Matrix4();
const ZERO = [0, 0, 0];
function eulerMatrix(e, out) {
  _eu.set(e[0] * D2R, e[1] * D2R, e[2] * D2R, 'ZYX');   // rz @ ry @ rx
  return out.makeRotationFromEuler(_eu);
}

export class Rig {
  constructor(data, pal, family, scheme, weaponProp) {
    if (!bodyMat) bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.data = data;
    const body = data.bodies[family] || data.bodies.man;
    const sIdx = scheme % body.schemes.length;
    const key = 'body:' + family + ':' + sIdx;
    let g = geoCache.get(key);
    if (!g) { g = bodyGeometry(body, body.schemes[sIdx], pal); geoCache.set(key, g); }

    // Bones: a root (the pose's root transform) and the skeleton's joints.
    this.root = new THREE.Bone();
    this.root.matrixAutoUpdate = false;
    const bones = [this.root];
    this.joints = {};
    const restWorld = {};
    for (const [name, parent, off] of data.skeleton) {
      const b = new THREE.Bone();
      b.matrixAutoUpdate = false;
      b.userData.off = off;
      (parent ? this.joints[parent] : this.root).add(b);
      this.joints[name] = b;
      bones.push(b);
      const pw = parent ? restWorld[parent] : new THREE.Matrix4();
      restWorld[name] = pw.clone().multiply(new THREE.Matrix4().makeTranslation(off[0], off[1], off[2]));
    }
    const inverses = [new THREE.Matrix4()].concat(data.skeleton.map(([n]) => restWorld[n].clone().invert()));
    const skeleton = new THREE.Skeleton(bones, inverses);
    const mesh = new THREE.SkinnedMesh(g, bodyMat);
    mesh.add(this.root);
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    this.mesh = mesh;
    this.group = new THREE.Group();
    this.group.add(mesh);
    this.group.scale.setScalar(UNIT);
    this.setWeapon(weaponProp);
  }

  setWeapon(name) {
    if (this.weapon) { this.joints.hand_r.remove(this.weapon); this.weapon = null; }
    if (!name) return;
    const w = propMesh(this.data, name, null);
    if (!w) return;
    w.matrixAutoUpdate = false;
    w.matrix.fromArray(this.data.hand_to_weapon.flat()).transpose();
    this.joints.hand_r.add(w);
    this.weapon = w;
  }

  // Pose from a clip at time t (ms). loop=false holds the last frame.
  pose(clipName, t, loop = true) {
    const clip = this.data.clips[clipName] || this.data.clips.stand;
    const n = clip.frames.length;
    let f = t / clip.interval;
    if (loop) f = ((f % n) + n) % n; else f = Math.max(0, Math.min(f, n - 1));
    const i0 = Math.floor(f), i1 = loop ? (i0 + 1) % n : Math.min(i0 + 1, n - 1);
    const a = f - i0;
    const p0 = clip.frames[i0], p1 = clip.frames[i1];
    const r0 = p0.root || { pos: ZERO, rot: ZERO }, r1 = p1.root || { pos: ZERO, rot: ZERO };
    const lerp3 = (u, v) => [u[0] + (v[0] - u[0]) * a, u[1] + (v[1] - u[1]) * a, u[2] + (v[2] - u[2]) * a];
    const rp = lerp3(r0.pos, r1.pos), rr = lerp3(r0.rot, r1.rot);
    // Lying poses swing the body about the feet and drop it 4.4 units, which
    // the classic sprites hide; in 3D, lift it so it lies on the ground.
    const lie = Math.min(1, Math.abs(Math.sin(rr[2] * D2R)));
    if (rp[1] < 0) rp[1] += 5.6 * lie;
    this.root.matrix.makeTranslation(rp[0], rp[1], rp[2]).multiply(eulerMatrix(rr, _m));
    for (const [name] of this.data.skeleton) {
      const j = this.joints[name];
      const e = lerp3(p0[name] || ZERO, p1[name] || ZERO);
      const o = j.userData.off;
      j.matrix.makeTranslation(o[0], o[1], o[2]).multiply(eulerMatrix(e, _m));
    }
  }

  // Event value of a clip at time t (the classic .event channel).
  event(clipName, t) {
    const clip = this.data.clips[clipName];
    if (!clip) return 0;
    const i = Math.min(clip.frames.length - 1, Math.floor(t / clip.interval));
    return clip.events[Math.max(0, i)] || 0;
  }

  duration(clipName) {
    const clip = this.data.clips[clipName];
    return clip ? clip.frames.length * clip.interval : 0;
  }

  // World position of the muzzle (or the right hand).
  muzzle(out) {
    this.group.updateMatrixWorld(true);
    const w = this.weapon || this.joints.hand_r;
    return out.set(this.weapon ? 3 : 0, 0.2, 0).applyMatrix4(w.matrixWorld);
  }
}

