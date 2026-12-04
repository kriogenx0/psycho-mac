// Vehicles that arrive during a fight: police cars drive in along the
// level's roads, stop across the road as a roadblock and let out two cops;
// an ambulance comes once bodies pile up. Parked vehicles block movement and
// bullets (World.blockers).

import * as THREE from 'three';
import { SZ } from './consts.js';
import { Person } from './game.js';

const D2R = Math.PI / 180;
const SPEED = 130;            // world units per second
const COP_TYPE = 3;           // personatorium: Officer
const FIRST_POLICE = 9000;    // ms after the first shot
const POLICE_EVERY = [35000, 55000];
const MAX_POLICE = 3;

export class Traffic {
  constructor(game, plan) {
    this.game = game;
    this.world = game.world;
    this.curves = (plan.road_curves || []).map(c => {
      const pts = c.map(([x, y]) => new THREE.Vector2(x, y * SZ));
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
      return { pts, cum, len: cum[cum.length - 1] };
    }).filter(c => c.len > 200);
    this.cars = [];
    this.nextPolice = null;
    this.police = 0;
    this.ambulance = false;
  }

  // Point and heading (engine degrees) at distance s along a curve.
  at(c, s) {
    s = Math.max(0, Math.min(c.len - 0.01, s));
    let i = 1;
    while (i < c.cum.length - 1 && c.cum[i] < s) i++;
    const a = c.pts[i - 1], b = c.pts[i];
    const t = (s - c.cum[i - 1]) / Math.max(1e-6, c.cum[i] - c.cum[i - 1]);
    const x = a.x + (b.x - a.x) * t, z = a.y + (b.y - a.y) * t;
    const rot = ((Math.atan2(-(b.y - a.y), b.x - a.x) / D2R) + 360) % 360;
    return { x, z, rot };
  }

  dispatch(kind) {
    const proto = this.world.vehicles && this.world.vehicles[kind];
    if (!proto || !this.curves.length) return;
    const g = this.game, d = g.dude;
    // The road end that starts farthest from the player, heading in.
    let best = null;
    for (const c of this.curves) {
      for (const dir of [1, -1]) {
        const p = this.at(c, dir > 0 ? 0 : c.len);
        let far = Math.hypot(p.x - d.x, p.z - d.z);
        // Don't start on top of a car that's still coming in.
        if (this.cars.some(v => v.c === c && v.dir === dir && v.travel < 200)) far -= 1e5;
        if (!best || far > best.far) best = { c, dir, far };
      }
    }
    const mesh = proto.clone();
    mesh.castShadow = true;
    g.scene.add(mesh);
    const light = new THREE.PointLight(0xff2020, 0, 160, 1.6);
    light.position.y = 30;
    mesh.add(light);
    const c = best.c;
    // Stop short of the player (police) or a little way in (ambulance).
    const stop = kind === 'police' ? 0.3 + Math.random() * 0.45 : 0.25 + Math.random() * 0.3;
    this.cars.push({
      kind, mesh, light, c, dir: best.dir, s: best.dir > 0 ? 0 : c.len,
      travel: 0, stopAt: c.len * stop, state: 'drive', half: proto.userData.half, t: 0,
    });
    g.say(kind === 'police' ? 'Police are on the way!' : 'An ambulance is coming.', 2500);
  }

  update(dt) {
    const g = this.game, now = g.time, s = dt / 1000;
    // Dispatch: police once shooting starts, then every so often while the
    // street still has hostiles; an ambulance once bodies pile up.
    if (g.stats.shots > 0 && this.nextPolice === null) this.nextPolice = now + FIRST_POLICE;
    if (this.nextPolice !== null && now > this.nextPolice && this.police < MAX_POLICE && !g.goalMet && !g.dude.dead) {
      this.dispatch('police');
      this.police++;
      this.nextPolice = now + POLICE_EVERY[0] + Math.random() * (POLICE_EVERY[1] - POLICE_EVERY[0]);
    }
    if (!this.ambulance && g.people.filter(p => !p.alive).length >= 3) {
      this.ambulance = true;
      setTimeout(() => this.dispatch('ambulance'), 4000);
    }
    for (const v of this.cars) {
      v.t += dt;
      if (v.state === 'drive') {
        const step = SPEED * s;
        const ahead = this.at(v.c, v.s + v.dir * (v.half[0] + 14));
        // Wait for anyone in the way rather than drive through them.
        const blocked = [g.dude, ...g.people].some(p => p.state !== 'Dead' && !p.dead &&
          Math.hypot(p.x - ahead.x, p.z - ahead.z) < v.half[1] + 10);
        if (!blocked) { v.s += v.dir * step; v.travel += step; }
        const p = this.at(v.c, v.s);
        v.x = p.x; v.z = p.z; v.rot = v.dir > 0 ? p.rot : (p.rot + 180) % 360;
        const near = Math.hypot(g.dude.x - v.x, g.dude.z - v.z) < 230;
        if (v.travel >= v.stopAt || (v.kind === 'police' && near && v.travel > 120)) this.park(v);
      } else if (v.state === 'turn') {
        // Swing across the road.
        const k = Math.min(1, v.t / 700);
        v.rot = v.rot0 + v.turn * k;
        if (k >= 1) {
          v.state = 'parked';
          this.world.blockers.push(v.block = { x: v.x, z: v.z, rot: v.rot, hx: v.half[0], hz: v.half[1], h: 30 });
          if (v.kind === 'police') this.letOut(v);
        }
      }
      v.mesh.position.set(v.x, 0, v.z);
      v.mesh.rotation.y = v.rot * D2R;
      // Light bar: alternate red and blue.
      const ph = Math.floor(now / 220) % 2;
      v.light.color.setHex(ph ? 0xff2020 : 0x2040ff);
      v.light.intensity = v.kind === 'police' || v.state === 'drive' ? 3.5 : 1.5;
    }
  }

  park(v) {
    v.state = 'turn';
    v.t = 0;
    v.rot0 = v.rot;
    v.turn = Math.random() < 0.5 ? 70 : -70;
  }

  letOut(v) {
    const g = this.game, info = g.data.persons[COP_TYPE];
    if (!info) return;
    const a = v.rot * D2R;
    for (const side of [1, -1]) {
      // Beside the doors.
      const ox = Math.sin(a) * side * (v.half[1] + 12), oz = Math.cos(a) * side * (v.half[1] + 12);
      let x = v.x + ox, z = v.z + oz;
      if (!this.world.canStand(x, z)) { x = v.x - ox * 0.2 + Math.cos(a) * (v.half[0] + 12) * side; z = v.z + oz * 0.2 - Math.sin(a) * (v.half[0] + 12) * side; }
      const p = new Person(g, { type: COP_TYPE, x, z, rot: v.rot, logic: 'hostile', weapon: 'CPistolID' }, info);
      p.suggested = 3;   // Engage straight away
      p.panic = true;
      g.people.push(p);
      g.hostiles++;
    }
    g.hudDirty = true;
  }

  dispose() {
    for (const v of this.cars) this.game.scene.remove(v.mesh);
    this.world.blockers.length = 0;
  }
}
