// People: the forge's smooth skinned bodies (tools/forge/body.py), the same
// models the classic game renders, posed from the same clips
// (tools/forge/humans.py CLIPS). Each clip is a list of poses (Euler angles
// per joint in degrees, applied z then y then x); frames are interpolated.
// Weapons and pickups are the forge's box props.

import * as THREE from 'three';
import { UNIT, PERSON_SCALE } from './consts.js';
import { sceneMaterial, surfaceUV } from './materials.js';
import { smoothProp } from './props3d.js';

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
  const smooth = smoothProp(name);
  if (smooth) return smooth;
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
  CFirestreamID: 'flmthrower', CDoubleBarrelID: 'shotgun', CFirebombID: 'cocktail',
};

const SKIN_MATS = new Set(['skin', 'mouth', 'eyes']);

// Stockier people (Alex, 2026-12-04: "Units should be thicker"). Height
// stays the same; each body part is pushed out from its bone's axis by
// these factors, and shoulders and hips sit wider to match the torso.
const THICK = { torso: 1.35, limb: 1.5, head: 1.12, end: 1.3 };
const TORSO = new Set(['pelvis', 'spine', 'neck']);
const WIDE_JOINTS = new Set(['shoulder_r', 'shoulder_l', 'hip_r', 'hip_l']);

// Skeleton offsets with the shoulders and hips moved out.
function thickSkeleton(skel) {
  return skel.map(([n, par, o]) => [n, par, WIDE_JOINTS.has(n) ? [o[0], o[1], o[2] * THICK.torso] : o]);
}

function restPositions(skel) {
  const w = {};
  for (const [n, par, o] of skel) {
    const b = par ? w[par] : [0, 0, 0];
    w[n] = [b[0] + o[0], b[1] + o[1], b[2] + o[2]];
  }
  return w;
}

// Thicken rest vertices: for each bone a vertex is weighted to, move it
// with the bone's shift and scale its distance from the bone's segment.
function thickenRest(rest, weights, skel) {
  const old = restPositions(skel), neu = restPositions(thickSkeleton(skel));
  const bones = skel.map(([n]) => {
    const child = skel.find(([, par]) => par === n);
    const a = old[n], b = child ? old[child[0]] : a;
    const f = n === 'head' ? THICK.head : TORSO.has(n) ? THICK.torso : child ? THICK.limb : THICK.end;
    const sh = [neu[n][0] - a[0], neu[n][1] - a[1], neu[n][2] - a[2]];
    return { a, d: [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f, sh };
  });
  return rest.map((p, i) => {
    const out = [0, 0, 0];
    let wsum = 0;
    for (const [j, w] of weights[i]) {
      const { a, d, f, sh } = bones[j];
      const L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / L2)) : 0;
      for (let k = 0; k < 3; k++) {
        const q = a[k] + d[k] * t;
        out[k] += w * (q + (p[k] - q) * f + sh[k]);
      }
      wsum += w;
    }
    return wsum > 0 ? out.map(v => v / wsum) : p;
  });
}

// Smooth-shaded body: normals welded over each rest vertex, colours kept per
// face (crisp seams between clothes), skin and clothes in two groups.
function bodyGeometry(body, scheme, pal, skel) {
  body = { ...body, rest: thickenRest(body.rest, body.weights, skel) };
  const order = [];
  body.tris.forEach((t, ti) => { if (SKIN_MATS.has(body.matNames[body.mats[ti]])) order.push(ti); });
  const nSkin = order.length;
  body.tris.forEach((t, ti) => { if (!SKIN_MATS.has(body.matNames[body.mats[ti]])) order.push(ti); });
  const n = body.tris.length * 3;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), nrm = new Float32Array(n * 3);
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  // Area-weighted normal per rest vertex.
  const vn = new Float32Array(body.rest.length * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const t of body.tris) {
    a.fromArray(body.rest[t[0]]); b.fromArray(body.rest[t[1]]); c.fromArray(body.rest[t[2]]);
    c.sub(b); a.sub(b); c.cross(a);
    for (const idx of t) { vn[idx * 3] += c.x; vn[idx * 3 + 1] += c.y; vn[idx * 3 + 2] += c.z; }
  }
  let v = 0;
  for (const ti of order) {
    const t = body.tris[ti];
    const cl = pal[scheme[body.matNames[body.mats[ti]]] || 1];
    for (const idx of t) {
      const p = body.rest[idx];
      pos[v * 3] = p[0]; pos[v * 3 + 1] = p[1]; pos[v * 3 + 2] = p[2];
      a.fromArray(vn, idx * 3).normalize();
      nrm[v * 3] = a.x; nrm[v * 3 + 1] = a.y; nrm[v * 3 + 2] = a.z;
      col[v * 3] = cl.r; col[v * 3 + 1] = cl.g; col[v * 3 + 2] = cl.b;
      body.weights[idx].forEach(([j, w], k) => { si[v * 4 + k] = j + 1; sw[v * 4 + k] = w; });
      v++;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  // Planar texture coordinates for the fine detail maps (weave, pores).
  g.setAttribute('uv', new THREE.BufferAttribute(surfaceUV(pos, null, 1, new Float32Array(n * 2)), 2));
  g.addGroup(0, nSkin * 3, 0);
  g.addGroup(nSkin * 3, n - nSkin * 3, 1);
  return g;
}

function bodyMaterials() {
  const skin = sceneMaterial('skin');
  skin.userData.tile = 1;
  const cloth = sceneMaterial('fabric');
  return [skin, cloth];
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
    if (!bodyMat) bodyMat = bodyMaterials();
    this.data = data;
    const body = data.bodies[family] || data.bodies.man;
    const sIdx = scheme % body.schemes.length;
    const key = 'body:' + family + ':' + sIdx;
    let g = geoCache.get(key);
    if (!g) { g = bodyGeometry(body, body.schemes[sIdx], pal, data.skeleton); geoCache.set(key, g); }

    // Bones: a root (the pose's root transform) and the skeleton's joints.
    this.root = new THREE.Bone();
    this.root.matrixAutoUpdate = false;
    const bones = [this.root];
    this.joints = {};
    const restWorld = {};
    for (const [name, parent, off] of thickSkeleton(data.skeleton)) {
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
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.mesh = mesh;
    this.group = new THREE.Group();
    this.group.add(mesh);
    this.group.scale.setScalar(UNIT * PERSON_SCALE);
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

