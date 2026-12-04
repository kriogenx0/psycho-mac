// Smooth, round versions of the forge's box props, in the same units and
// footprint: the grenade (in hand, thrown, and as a pickup) and the barrel.

import * as THREE from 'three';
import { detailSet } from './materials.js';

const cache = new Map();

function mat(color, rough, metal, set) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
  if (set) { const d = detailSet(set); m.normalMap = d.normalMap; m.roughnessMap = d.roughnessMap; }
  return m;
}

// A fragmentation grenade: a segmented ovoid body, a fuse head, the lever
// (spoon) down its side and a pull ring. Stands on y = 0, about 1 unit tall.
function grenadeGroup() {
  const g = new THREE.Group();
  const body = new THREE.SphereGeometry(1, 48, 32);
  const p = body.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const th = Math.atan2(v.z, v.x), y = v.y;
    // Grooves: 6 round, 5 along the height, softened.
    const gr = Math.pow(Math.abs(Math.cos(th * 3)), 10) + Math.pow(Math.abs(Math.cos(y * Math.PI * 2.5)), 10);
    const k = (1 - 0.06 * Math.min(1, gr)) * (1 - 0.18 * Math.max(0, y) ** 2);
    p.setXYZ(i, v.x * 0.36 * k, 0.37 + y * 0.37 * (y > 0 ? 0.95 : 1), v.z * 0.36 * k);
  }
  body.computeVertexNormals();
  const olive = mat(0x4a5230, 0.62, 0.15, 'metal');
  const steel = mat(0x8a8c88, 0.38, 0.85, 'metal');
  const m = new THREE.Mesh(body, olive);
  g.add(m);
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.16, 24), steel);
  head.position.y = 0.78;
  g.add(head);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), steel);
  cap.position.y = 0.86;
  g.add(cap);
  // Lever: a thin curved strip following the body down one side.
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12, a = t * 1.25;
    pts.push(new THREE.Vector3(0.12 + Math.sin(a) * 0.27, 0.86 - (1 - Math.cos(a)) * 0.42 - t * 0.12, 0));
  }
  const lever = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.03, 8, false), steel);
  lever.scale.z = 2.2;
  g.add(lever);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.018, 8, 24), steel);
  ring.position.set(-0.14, 0.8, 0);
  ring.rotation.y = Math.PI / 2;
  g.add(ring);
  return g;
}

// A 55-gallon drum: rolled hoops, a rim lip and an inset lid. Radius 1.15,
// height 3.2, like the box version.
function barrelGroup() {
  const g = new THREE.Group();
  const prof = [];
  const R = 1.12, H = 3.2;
  const hoop = (y) => 0.05 * Math.exp(-(((y - 0.95) / 0.09) ** 2)) + 0.05 * Math.exp(-(((y - 2.25) / 0.09) ** 2));
  prof.push(new THREE.Vector2(0.001, 0.02), new THREE.Vector2(R - 0.06, 0.02), new THREE.Vector2(R + 0.02, 0.07));
  for (let i = 0; i <= 40; i++) {
    const y = 0.12 + (H - 0.24) * i / 40;
    prof.push(new THREE.Vector2(R + hoop(y), y));
  }
  prof.push(new THREE.Vector2(R + 0.03, H - 0.06), new THREE.Vector2(R - 0.03, H), new THREE.Vector2(R - 0.1, H - 0.05),
    new THREE.Vector2(0.001, H - 0.06));
  const geo = new THREE.LatheGeometry(prof, 48);
  const red = mat(0x8c1d14, 0.5, 0.35, 'paint');
  const m = new THREE.Mesh(geo, red);
  g.add(m);
  const bung = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 20), mat(0x6c6e6c, 0.4, 0.8));
  bung.position.set(0.55, H - 0.04, 0.2);
  g.add(bung);
  return g;
}

const BUILD = { grenade: grenadeGroup, grenadeicon: () => { const g = grenadeGroup(); g.scale.setScalar(1.25); return g; }, barrel: barrelGroup };

/** A smooth prop by its forge name, or null when there is none. */
export function smoothProp(name) {
  const f = BUILD[name];
  if (!f) return null;
  if (!cache.has(name)) cache.set(name, f());
  const g = cache.get(name).clone();
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}
