// Characters: the forge's low-poly box people, posed in the browser.
//
// game.json carries the shared skeleton, each family's boxes (in joint space)
// with their colour schemes, and every clip as a list of poses (Euler angles
// per joint, degrees, applied z then y then x, as in tools/forge/rig.py).
// Each joint is an Object3D in a hierarchy, so posing is just setting local
// matrices; frames are interpolated for smooth motion.

import * as THREE from 'three';
import { UNIT } from './consts.js';

const QUADS = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]];
const D2R = Math.PI / 180;

const geoCache = new Map();
let personMat = null;

export function boxesGeometry(corners, colors, pal) {
  // corners: list of 8-point boxes; colors: palette index per box.
  const pos = [], col = [];
  const c = new THREE.Color();
  corners.forEach((v, b) => {
    c.copy(pal[colors[b]]);
    for (const [a, bb, cc, d] of QUADS) {
      for (const k of [a, bb, cc, a, cc, d]) {
        pos.push(v[k][0], v[k][1], v[k][2]);
        col.push(c.r, c.g, c.b);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// Prop boxes (lo, hi, colour, taper) -> 8-corner boxes, as rig.Mesh.box does.
export function propCorners(boxes) {
  return boxes.map(({ lo, hi, taper }) => {
    const [x0, y0, z0] = lo, [x1, y1, z1] = hi;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const p = (x, y, z) => (y === y0 && taper !== 1)
      ? [cx + (x - cx) * taper, y, cz + (z - cz) * taper] : [x, y, z];
    return [p(x0, y0, z0), p(x1, y0, z0), p(x1, y1, z0), p(x0, y1, z0),
            p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)];
  });
}

export function propMesh(data, name, pal, mat) {
  const key = 'prop:' + name;
  let g = geoCache.get(key);
  if (!g) {
    const boxes = name === 'barrel' ? data.barrel : data.props[name];
    g = boxesGeometry(propCorners(boxes), boxes.map(b => b.c), pal);
    geoCache.set(key, g);
  }
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  return m;
}

function eulerMatrix(e, out) {
  // rz(z) @ ry(y) @ rx(x)  ==  three.js Euler order 'ZYX'.
  _eu.set(e[0] * D2R, e[1] * D2R, e[2] * D2R, 'ZYX');
  return out.makeRotationFromEuler(_eu);
}
const _eu = new THREE.Euler();
const _m = new THREE.Matrix4();
const _t = new THREE.Matrix4();
const ZERO = [0, 0, 0];

export class Rig {
  constructor(data, pal, family, scheme, weapon) {
    if (!personMat) personMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.data = data;
    const fam = data.families[family];
    const sch = fam.schemes[scheme % fam.schemes.length];
    this.group = new THREE.Group();
    this.root = new THREE.Object3D();
    this.root.matrixAutoUpdate = false;
    this.group.add(this.root);
    this.group.scale.setScalar(UNIT);
    this.joints = {};
    for (const [name, parent, off] of data.skeleton) {
      const j = new THREE.Object3D();
      j.matrixAutoUpdate = false;
      j.userData.off = off;
      (parent ? this.joints[parent] : this.root).add(j);
      this.joints[name] = j;
      const key = family + ':' + (scheme % fam.schemes.length) + ':' + name;
      let g = geoCache.get(key);
      if (g === undefined) {
        const boxes = fam.boxes.filter(b => b.joint === name);
        g = boxes.length ? boxesGeometry(boxes.map(b => b.corners), boxes.map(b => sch[b.mat]), pal) : null;
        geoCache.set(key, g);
      }
      if (g) {
        const mesh = new THREE.Mesh(g, personMat);
        mesh.castShadow = true;
        j.add(mesh);
      }
    }
    if (weapon) {
      const w = propMesh(data, weapon, pal, personMat);
      w.matrixAutoUpdate = false;
      w.matrix.fromArray(data.hand_to_weapon.flat()).transpose();
      this.joints.hand_r.add(w);
      this.weapon = w;
    }
    this.clip = null;
    this.time = 0;
  }

  // Pose from a clip at time t (ms). loop=false holds the last frame.
  pose(clipName, t, loop = true) {
    const clip = this.data.clips[clipName];
    const n = clip.frames.length;
    let f = t / clip.interval;
    if (loop) f = ((f % n) + n) % n; else f = Math.min(f, n - 1);
    const i0 = Math.floor(f), i1 = loop ? (i0 + 1) % n : Math.min(i0 + 1, n - 1);
    const a = f - i0;
    const p0 = clip.frames[i0], p1 = clip.frames[i1];
    // Root.
    const r0 = p0.root || { pos: ZERO, rot: ZERO }, r1 = p1.root || { pos: ZERO, rot: ZERO };
    const lerp3 = (u, v) => [u[0] + (v[0] - u[0]) * a, u[1] + (v[1] - u[1]) * a, u[2] + (v[2] - u[2]) * a];
    const rp = lerp3(r0.pos, r1.pos), rr = lerp3(r0.rot, r1.rot);
    this.root.matrix.makeTranslation(rp[0], rp[1], rp[2]).multiply(eulerMatrix(rr, _m));
    for (const [name] of this.data.skeleton) {
      const j = this.joints[name];
      const e = lerp3(p0[name] || ZERO, p1[name] || ZERO);
      const o = j.userData.off;
      j.matrix.makeTranslation(o[0], o[1], o[2]).multiply(eulerMatrix(e, _t));
    }
    this.root.matrixWorldNeedsUpdate = true;
  }

  // World position of the weapon muzzle (approximate: along the gun's +x).
  muzzle(out) {
    const w = this.weapon || this.joints.hand_r;
    return out.set(3, 0.2, 0).applyMatrix4(w.matrixWorld);
  }
}
