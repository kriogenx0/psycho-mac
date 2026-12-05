// The sentry gun, ported from the C++ (CSentry, sentry.cpp): a turret on a
// stand that turns towards the dude at its angular velocity and fires when it
// is lined up, in range and has a clear shot. Bullets and fire only spark off
// it; an explosion throws it into the air, still firing, and it dies when it
// lands. Its bullets fly over anyone ducking (ms_u32WeaponExcludeBits has
// CSmash::Ducking).
// Units: realm units, engine degrees (0 = +x, 90 = -z), ms of game time.
//
// This file is part of Psycho, derived from POSTAL (GPL v2); see LICENSE.

import * as THREE from 'three';
import { UNIT } from './consts.js';
import { propMesh } from './rig.js';
import { sfx } from './audio.js';

const D2R = Math.PI / 180;
const mod360 = (a) => ((a % 360) + 360) % 360;
const rnd = (n) => Math.floor(Math.random() * n);
const GRAVITY = -(25 * 9.8);    // reality.h, as CThing3d::WhileBlownUp falls

export const SENTRY = {
  hitLimit: 150,            // ms_sHitLimit
  blowupVel: 190,           // ms_dBlowupVelocity
  waitTime: 500,            // Init: m_lTimer = now + 500
  angularVel: 360,          // m_dAngularVelocity default, degrees per second
  // The level editor's usual setup (the commented defaults in CSentry::Load).
  rounds: 32000, range: 280, delay: 500, weapon: 'CShotGunID',
  radius: 18,               // what bullets and rockets hit
};
const SCALE = UNIT * 1.3;
const STAND_H = 3.0 * SCALE;      // the stand's rigid "stand" link: where the turret sits
const TIP = 3.0 * SCALE;          // the gun's "tip" link: the muzzle

export class Sentry {
  constructor(game, spec) {
    this.game = game;
    this.x = spec.x; this.z = spec.z; this.y = STAND_H;
    this.rot = spec.rot ?? 0;
    this.weaponType = spec.weapon || SENTRY.weapon;
    this.rounds = spec.rounds ?? SENTRY.rounds;
    this.sqRange = (spec.range ?? SENTRY.range) ** 2;
    this.delay = spec.delay ?? SENTRY.delay;
    this.state = 'Wait';
    this.timer = game.time + SENTRY.waitTime;
    this.hp = SENTRY.hitLimit;
    this.dead = false;
    this.hostile = false;          // turrets don't count towards the level's hostiles
    this.ignoresDucked = true;
    this.base = this.mesh('stand');
    this.gun = this.mesh('sentry');
    this.base.position.set(this.x, 0, this.z);
    this.gun.position.set(this.x, this.y, this.z);
    this.gun.rotation.y = this.rot * D2R;
  }

  mesh(name) {
    const m = propMesh(this.game.data, name, this.game.pal);
    m.scale.setScalar(SCALE);
    this.game.scene.add(m);
    return m;
  }

  get ducked() { return false; }

  muzzle() {
    const a = this.rot * D2R;
    return new THREE.Vector3(this.x + Math.cos(a) * TIP, this.y, this.z - Math.sin(a) * TIP);
  }

  update(dt) {
    const g = this.game, now = g.time, s = dt / 1000;
    if (this.state === 'Wait') {
      if (now > this.timer) this.state = 'Guard';
    } else if (this.state === 'Guard') {
      const d = g.nearestDude();
      if (d) {
        // Turn the short way round, no further than this frame allows; lined
        // up means it may shoot this time.
        const want = mod360(Math.atan2(-(d.z - this.z), d.x - this.x) / D2R);
        const ccl = mod360(want - this.rot), cl = mod360(360 - want + this.rot);
        let step = s * SENTRY.angularVel, onTarget = false;
        const dist = Math.min(ccl, cl);
        if (dist < step) { step = dist; onTarget = true; }
        this.rot = mod360(this.rot + (ccl < cl ? step : -step));
        const sq = (d.x - this.x) ** 2 + (d.z - this.z) ** 2;
        if (onTarget && sq < this.sqRange && now > this.timer && this.rounds > 0) {
          if (this.clearShot(Math.sqrt(sq))) this.shoot(Math.sqrt(sq));
        }
      }
    } else if (this.state === 'BlownUp') {
      // CThing3d::WhileBlownUp: up and down under gravity, spinning, still firing.
      this.vy += GRAVITY * s;
      this.y += this.vy * s;
      this.x += this.vx * s; this.z += this.vz * s;
      this.rot = mod360(this.rot + this.spinY * s);
      this.gun.rotation.z += this.spinZ * s * D2R;
      if (now > this.timer && this.rounds > 0) this.shoot(null);
      if (this.y <= 2) {
        this.y = 2;
        this.state = 'Dead';
        this.dead = true;
        this.gun.rotation.z = Math.PI / 2 * (Math.random() < 0.5 ? 1 : -1);
        g.fx.explosion(this.x, this.z);
        sfx.boom(g.volumeAt(this.x, this.z), g.panAt(this.x));
      }
    }
    this.gun.position.set(this.x, this.y, this.z);
    this.gun.rotation.y = this.rot * D2R;
  }

  // CDoofus::TryClearShot(angle, 3): the line to the dude clears the terrain.
  clearShot(range) {
    const m = this.muzzle();
    return this.game.world.clearDistance(m.x, m.y, m.z, this.rot, range, 3) >= range - 3;
  }

  shoot(range) {
    const g = this.game;
    if (this.weaponType === 'CRocketID' || this.weaponType === 'CHeatseekerID') g.arsenal.rocket(this, this.weaponType === 'CHeatseekerID');
    else if (this.weaponType === 'CGrenadeID') g.throwGrenade(this, range);
    else g.fireBullets(this);
    this.rounds--;
    this.timer = g.time + this.delay;
  }

  // Bulletproof: a spark and a clank where the bullet hit.
  onShot(dmg, angle) {
    const a = mod360(angle + 180) * D2R;
    this.game.fx.sparks(this.x + Math.cos(a) * 8 + rnd(8) - 4, this.y - rnd(10), this.z - Math.sin(a) * 8 + rnd(8) - 4, 5);
    sfx.clink(this.game.volumeAt(this.x, this.z) * 0.7);
  }

  // Fireproof.
  onBurn() {}

  onExplosion(x, z) {
    if (this.state === 'BlownUp' || this.state === 'Dead') return;
    this.state = 'BlownUp';
    this.hp = 0;
    this.timer = this.game.time;
    const a = Math.atan2(this.z - z, this.x - x);
    // CCharacter::OnExplosionMsg's push, then x1.4 sideways and x1.1 up.
    this.vx = Math.cos(a) * 60 * 1.4; this.vz = Math.sin(a) * 60 * 1.4;
    this.vy = SENTRY.blowupVel * 1.1;
    this.spinY = rnd(720); this.spinZ = rnd(720);
    // Show the gun and its stand as damaged.
    this.game.scene.remove(this.base); this.game.scene.remove(this.gun);
    this.base = this.mesh('stand_damaged'); this.base.position.set(this.x, 0, this.z);
    const r = this.gun.rotation.clone();
    this.gun = this.mesh('sentry_damaged'); this.gun.rotation.copy(r);
    this.game.fx.sparks(this.x, this.y, this.z, 12);
  }

  dispose() {
    this.game.scene.remove(this.base);
    this.game.scene.remove(this.gun);
  }
}
