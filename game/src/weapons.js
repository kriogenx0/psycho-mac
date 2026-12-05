// The classic game's thrown, launched and laid weapons, and fire, ported from
// the C++ (rocket.cpp, heatseeker.cpp, firebomb.cpp, napalm.cpp, fire.cpp,
// fireball.cpp, mine.cpp). Constants are the C++ ones (ms_* statics).
// Units: realm units, engine degrees (0 = +x, 90 = -z), ms of game time.
//
// This file is part of Psycho, derived from POSTAL (GPL v2); see LICENSE.

import { UNIT, PERSON_SCALE } from './consts.js';
import { propMesh } from './rig.js';
import { sfx } from './audio.js';

const D2R = Math.PI / 180;
const mod360 = (a) => ((a % 360) + 360) % 360;
const rnd = (n) => Math.floor(Math.random() * n);
const GRAVITY = -(25 * 9.8);
const HIT_R = 10;

// CRocket / CHeatseeker.
const ROCKET = { acc: 250, maxVel: 250, arming: 500, offScreen: 200, close: 30 };
const SEEKER = { seekRadius: 150, angVel: 120 };
// CFirebomb / CFirefrag.
const FIREBOMB = { vertVel: 40, horizVel: 250, primaryBurn: 10000, secondaryBurn: 7000 };
const FRAG = { horizVel: 60, minBounce: 30, transfer: -0.4, maxExplosions: 4 };
// CNapalm.
const NAPALM = { drag: 300, vertVel: 30, horizVel: 300, minFireSq: 5 * 5 };
// CFire.
const FIRE = { large: 20, small: 8, collisionTime: 250, damage: 10 };
// CFireball / CFirestream: three balls 0, 12 and 24 units apart.
const FIREBALL = { vel: 300, live: 500, offsets: [0, 12, 24] };
// CMine.
const MINE = { proximity: 10, bettyRadius: 60, fuse: 6000, arming: 5000, delay: 150, bounceVel: 80 };
// CCharacter burning (character.cpp BURN_DURATION).
export const BURN_DURATION = 2500;

export const MINE_KINDS = ['proximity', 'timed', 'remote', 'betty'];
export const MINE_LABEL = { proximity: 'Proximity mine', timed: 'Timed mine', remote: 'Remote mine', betty: 'Bouncing Betty' };

// Flame particles (fire.js kinds).
const P_FLAME = 0, P_EMBER = 1, P_GLOW = 2, P_SMOKE = 3;

export class Arsenal {
  constructor(game) {
    this.game = game;
    this.shots = [];     // rockets, seekers, firebombs, frags, napalm cans, fireballs
    this.fires = [];     // CFire
    this.mines = [];     // CMine
  }

  get fx() { return this.game.fx; }

  mesh(name, scale = 1) {
    const m = name ? propMesh(this.game.data, name, this.game.pal) : null;
    if (!m) return null;
    m.scale.setScalar(UNIT * PERSON_SCALE * scale);
    this.game.scene.add(m);
    return m;
  }

  drop(s) { if (s.mesh) this.game.scene.remove(s.mesh); }

  // Characters a weapon can hit: the dude for people, people for the dude,
  // everyone for things nobody owns any more (fires, mines).
  targets() { return [this.game.dude, ...this.game.people]; }

  live(t) { return !t.dead && !['Die', 'Dead', 'BlownUp'].includes(t.state); }

  // Horizontal speed that lands an arc at range (CWeapon::SetRangeToTarget).
  rangeVel(vv, range, maxVel) {
    const t = (vv + Math.sqrt(vv * vv + 2 * -GRAVITY * 30)) / -GRAVITY;
    return Math.min(maxVel * 1.6, range / (t + 0.35));
  }

  // --- launching ----------------------------------------------------------

  rocket(who, seek = false) {
    const m = who.muzzle();
    this.shots.push({ kind: seek ? 'seeker' : 'rocket', x: m.x, y: Math.max(16, m.y), z: m.z, rot: who.rot,
      hv: 60, armed: this.game.time + ROCKET.arming, owner: who, smokeT: 0,
      mesh: this.mesh(seek ? 'gmissile' : 'missile', 1.2) });
    sfx.rocket(this.vol(who));
  }

  firebomb(who, range) {
    const m = who.muzzle();
    const hv = range != null ? this.rangeVel(FIREBOMB.vertVel, range, FIREBOMB.horizVel) : FIREBOMB.horizVel;
    this.shots.push({ kind: 'firebomb', x: m.x, y: Math.max(20, m.y), z: m.z, rot: who.rot, hv, vv: FIREBOMB.vertVel,
      owner: who, spin: 0, mesh: this.mesh('cocktail') });
    sfx.throw(this.vol(who));
  }

  napalm(who, range) {
    const m = who.muzzle();
    const hv = range != null ? this.rangeVel(NAPALM.vertVel, range, NAPALM.horizVel) : NAPALM.horizVel;
    this.shots.push({ kind: 'napalm', x: m.x, y: Math.max(20, m.y), z: m.z, rot: who.rot, hv, vv: NAPALM.vertVel,
      owner: who, slide: false, fx0: m.x, fz0: m.z, mesh: this.mesh('napalmcan') });
    sfx.throw(this.vol(who));
  }

  // CFirestream: three fireballs a short way apart, flying out together.
  flame(who) {
    const m = who.muzzle(), a = (who.rot + rnd(10) - 5) * D2R;
    for (const off of FIREBALL.offsets) {
      this.shots.push({ kind: 'fireball', x: m.x + Math.cos(a) * off, y: m.y, z: m.z - Math.sin(a) * off,
        rot: who.rot, owner: who, until: this.game.time + FIREBALL.live, hitT: 0 });
    }
  }

  // Lay a mine at the feet (CDude State_PutDown).
  mine(who, kind) {
    const g = this.game;
    const mine = { kind, x: who.x, z: who.z, y: 0, owner: who, state: 'idle',
      timer: g.time + (kind === 'timed' ? MINE.fuse : MINE.arming), mesh: this.mesh('minecrate', 0.45) };
    if (mine.mesh) mine.mesh.position.set(mine.x, 0, mine.z);
    this.mines.push(mine);
    sfx.clink(1);
  }

  detonate(owner) {
    for (const m of this.mines) if (m.kind === 'remote' && m.owner === owner && m.state === 'idle') { m.state = 'explode'; m.timer = 0; }
  }

  vol(who) { return who === this.game.dude ? 1 : this.game.volumeAt(who.x, who.z); }

  // --- fire -----------------------------------------------------------------

  // CFire::Setup. large: radius 20, else 8. follow: a character it burns on.
  startFire(x, z, ms, large, owner, follow = null) {
    const g = this.game;
    if (!follow && g.world.heightAt(x, z) > 24) return null;   // not inside a building
    const f = { x, z, r: large ? FIRE.large : FIRE.small, born: g.time, until: g.time + ms, owner, follow,
      nextHit: g.time + FIRE.collisionTime, acc: 0 };
    this.fires.push(f);
    return f;
  }

  // Characters and barrels touching a fire get a Burn message.
  burnAround(f) {
    const g = this.game;
    for (const t of this.targets()) {
      if (!this.live(t) || t === f.follow) continue;
      if ((t.x - f.x) ** 2 + (t.z - f.z) ** 2 < (f.r + HIT_R) ** 2) t.onBurn(FIRE.damage, f.owner);
    }
    for (const b of g.barrels) {
      if (!b.dead && (b.x - f.x) ** 2 + (b.z - f.z) ** 2 < (f.r + 10) ** 2) g.shootBarrel(b);
    }
    for (const m of this.mines) {
      if (m.state !== 'explode' && (m.x - f.x) ** 2 + (m.z - f.z) ** 2 < (f.r + 6) ** 2) { m.state = 'explode'; m.timer = g.time + MINE.delay; }
    }
  }

  // A barrel or napalm burst: fires scattered round the spot (CBarrel burning).
  fireBurst(x, z, n, owner) {
    for (let i = 0; i < n; i++) this.startFire(x - 20 + rnd(40), z - 20 + rnd(40), 4000 + rnd(9000), true, owner);
  }

  // --- update ---------------------------------------------------------------

  update(dt) {
    const g = this.game, now = g.time, s = dt / 1000, w = g.world;
    // Things launched during this pass (fire fragments) join afterwards.
    const cur = this.shots;
    this.shots = [];
    const kept = cur.filter(p => {
      const keep = this['u_' + p.kind](p, s, now, w);
      if (!keep) this.drop(p);
      else if (p.mesh) {
        p.mesh.position.set(p.x, p.y, p.z);
        p.mesh.rotation.set(0, p.rot * D2R, p.spin ? -p.spin : 0);
      }
      return keep;
    });
    this.shots = kept.concat(this.shots);

    // Fires.
    const pf = this.fx.fire;
    this.fires = this.fires.filter(f => {
      if (f.follow) {
        if (!f.follow.burning) return false;
        f.x = f.follow.x; f.z = f.follow.z;
      }
      if (now > f.until) return false;
      if (now > f.nextHit) { f.nextHit = now + FIRE.collisionTime; this.burnAround(f); }
      // Flames: brightest at the start, dying down near the end.
      const left = (f.until - now) / Math.max(1, f.until - f.born);
      const heat = Math.min(1, left * 3), big = f.r === FIRE.large;
      f.acc += dt * (big ? 22 : 12) * (0.3 + heat);
      while (f.acc >= 1) {
        f.acc -= 1;
        const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * f.r * 0.7;
        const y = f.follow ? 8 + Math.random() * 16 : 2;
        pf.emit(P_FLAME, f.x + Math.cos(a) * d, y, f.z + Math.sin(a) * d, (big ? 18 : 11) + Math.random() * (big ? 16 : 8) * heat,
          0, 45 + Math.random() * 50, 0, 0.35 + Math.random() * 0.3);
        if (Math.random() < 0.12) {
          pf.emit(P_SMOKE, f.x, 22, f.z, 22, 4, 35 + Math.random() * 25, 2, 1.8 + Math.random(), 40);
          pf.smokeTone(pf.n - 1, 0.09);
        }
      }
      return true;
    });

    // Mines (CMine::Update).
    this.mines = this.mines.filter(m => {
      if (m.state === 'idle' && m.kind !== 'remote' && now > m.timer) {
        if (m.kind === 'timed') m.state = 'explode';
        else m.state = 'armed';
      }
      if (m.state === 'armed') {
        const r = m.kind === 'betty' ? MINE.bettyRadius : MINE.proximity + HIT_R;
        if (this.targets().some(t => this.live(t) && (t.x - m.x) ** 2 + (t.z - m.z) ** 2 < r * r)) {
          if (m.kind === 'betty') { m.state = 'go'; m.vv = MINE.bounceVel; sfx.clink(this.game.volumeAt(m.x, m.z)); }
          else { m.state = 'explode'; m.timer = now + MINE.delay; }
        }
      }
      if (m.state === 'go') {
        // Bouncing Betty: hops up and blows at the top of the hop.
        m.y += m.vv * s; m.vv += GRAVITY * s;
        if (m.vv <= 0) m.state = 'explode', m.timer = 0;
      }
      if (m.mesh) m.mesh.position.set(m.x, m.y, m.z);
      if (m.state === 'explode' && now >= m.timer) {
        this.drop(m);
        g.explode(m.x, m.z, m.owner);
        return false;
      }
      return true;
    });
  }

  // Straight-flying rocket; a heat seeker turns towards the nearest warm
  // target. Both fly over anyone ducking.
  u_rocket(p, s, now, w) {
    p.hv = Math.min(ROCKET.maxVel, p.hv + ROCKET.acc * s);
    if (p.kind === 'seeker' && now > p.armed - 250) this.seek(p, s);
    const a = p.rot * D2R, d = p.hv * s;
    const nx = p.x + Math.cos(a) * d, nz = p.z - Math.sin(a) * d;
    p.smokeT -= s * 1000;
    if (p.smokeT <= 0) {
      p.smokeT = 25;
      this.fx.fire.emit(P_SMOKE, p.x - Math.cos(a) * 6, p.y, p.z + Math.sin(a) * 6, 9, 0, 6, 0, 1.0, 22);
      this.fx.fire.smokeTone(this.fx.fire.n - 1, 0.55);
      this.fx.fire.emit(P_FLAME, p.x - Math.cos(a) * 5, p.y, p.z + Math.sin(a) * 5, 9, 0, 0, 0, 0.12);
    }
    const W = w.W || 1e9, H = w.D || 1e9;
    if (w.heightAt(nx, nz) > p.y || (w.blockers.length && w.blockedAt(nx, nz, p.y))) {
      return this.boom(p);
    }
    if (nx < -ROCKET.offScreen || nz < -ROCKET.offScreen || nx > W + ROCKET.offScreen || nz > H + ROCKET.offScreen) return this.boom(p);
    p.x = nx; p.z = nz;
    if (now > p.armed) {
      for (const t of this.targets()) {
        if (t === p.owner || !this.live(t) || t.ducked) continue;
        if ((t.x - p.x) ** 2 + (t.z - p.z) ** 2 < (HIT_R + 4) ** 2) return this.boom(p);
      }
      for (const b of this.game.barrels) if (!b.dead && (b.x - p.x) ** 2 + (b.z - p.z) ** 2 < 14 * 14) return this.boom(p);
      // Sentries (CSmash::Sentry is in the rocket's include bits).
      for (const t of this.game.sentries || []) {
        if (t !== p.owner && this.live(t) && (t.x - p.x) ** 2 + (t.z - p.z) ** 2 < 18 * 18) return this.boom(p);
      }
    }
    return true;
  }

  u_seeker(p, s, now, w) { return this.u_rocket(p, s, now, w); }

  seek(p, s) {
    let best = null, bd = SEEKER.seekRadius ** 2;
    const a = p.rot * D2R, fx = p.x + Math.cos(a) * SEEKER.seekRadius * 0.6, fz = p.z - Math.sin(a) * SEEKER.seekRadius * 0.6;
    for (const t of this.targets()) {
      if (t === p.owner || !this.live(t) || t.ducked || t.state === 'Writhing') continue;
      const d = (t.x - fx) ** 2 + (t.z - fz) ** 2;
      if (d < bd) { bd = d; best = t; }
    }
    if (!best) return;
    const want = mod360(Math.atan2(-(best.z - p.z), best.x - p.x) / D2R);
    let diff = ((want - p.rot + 540) % 360) - 180;
    const step = SEEKER.angVel * s;
    p.rot = mod360(p.rot + Math.max(-step, Math.min(step, diff)));
  }

  boom(p) { this.game.explode(p.x, p.z, p.owner); return false; }

  // Thrown things that arc and land (grenade physics, CFirebomb State_Go).
  arc(p, s, w) {
    const a = p.rot * D2R;
    const nx = p.x + Math.cos(a) * p.hv * s, nz = p.z - Math.sin(a) * p.hv * s;
    const pv = p.vv;
    p.vv += GRAVITY * s;
    let ny = p.y + p.vv * s;
    const h = w.heightAt(nx, nz);
    if (h > p.y) { p.wall = true; return 'wall'; }
    p.x = nx; p.z = nz;
    if (ny <= h) { p.y = h; p.landVel = pv; return 'ground'; }
    p.y = ny;
    p.spin = (p.spin || 0) + s * 8;
    return 'air';
  }

  u_firebomb(p, s, now, w) {
    const r = this.arc(p, s, w);
    if (r === 'air') return true;
    // Smash: a big fire and eight burning fragments bouncing outward.
    const g = this.game;
    this.startFire(p.x, p.z, FIREBOMB.primaryBurn, true, p.owner);
    g.fx.flash(p.x, 20, p.z, 5, 0.25, 0xff7a30);
    sfx.boom(g.volumeAt(p.x, p.z) * 0.6, g.panAt(p.x));
    for (let i = 0; i < 8; i++) {
      this.shots.push({ kind: 'frag', x: p.x, y: p.y + 1, z: p.z, rot: i * 45 + rnd(45), hv: FRAG.horizVel,
        vv: Math.max(40, -(p.landVel || -80) * 0.5), owner: p.owner, n: 0 });
    }
    return false;
  }

  u_frag(p, s, now, w) {
    const r = this.arc(p, s, w);
    if (r === 'wall') { p.rot = mod360(p.rot + 180); p.hv *= 0.5; return true; }
    if (r === 'air') {
      if (Math.random() < 0.5) this.fx.fire.emit(P_FLAME, p.x, p.y, p.z, 8, 0, 10, 0, 0.2);
      return true;
    }
    this.startFire(p.x, p.z, FIREBOMB.secondaryBurn, false, p.owner);
    p.n++;
    if (-p.landVel > FRAG.minBounce && p.n <= FRAG.maxExplosions) { p.vv = p.landVel * FRAG.transfer; p.y += 0.5; return true; }
    return false;
  }

  // Napalm: flies like a grenade, then slides along the ground laying fire.
  u_napalm(p, s, now, w) {
    if (!p.slide) {
      const r = this.arc(p, s, w);
      if (r === 'wall') { this.fireBurst(p.x, p.z, 4, p.owner); return this.boom(p); }
      if (r === 'ground') { p.slide = true; p.fx0 = p.x; p.fz0 = p.z; }
      return true;
    }
    if ((p.x - p.fx0) ** 2 + (p.z - p.fz0) ** 2 > NAPALM.minFireSq) {
      p.fx0 = p.x; p.fz0 = p.z;
      this.startFire(p.x - 20 + rnd(40), p.z - 20 + rnd(40), 4000 + rnd(9000), true, p.owner);
    }
    p.hv -= NAPALM.drag * s;
    const a = p.rot * D2R;
    const nx = p.x + Math.cos(a) * p.hv * s, nz = p.z - Math.sin(a) * p.hv * s;
    if (p.hv <= 0 || w.heightAt(nx, nz) > p.y + 2) { this.fireBurst(p.x, p.z, 3, p.owner); return this.boom(p); }
    p.x = nx; p.z = nz;
    return true;
  }

  // Flamethrower fireball: flies out, burns what it touches, then is gone.
  u_fireball(p, s, now, w) {
    if (now > p.until) return false;
    const a = p.rot * D2R, d = FIREBALL.vel * s;
    const nx = p.x + Math.cos(a) * d, nz = p.z - Math.sin(a) * d;
    if (w.heightAt(nx, nz) > p.y) {
      if (Math.random() < 0.15) this.startFire(p.x, p.z, 1500 + rnd(1500), false, p.owner);
      return false;
    }
    p.x = nx; p.z = nz;
    const t = 1 - (p.until - now) / FIREBALL.live;
    this.fx.fire.emit(P_FLAME, p.x, p.y - t * 10, p.z, 10 + t * 22, Math.cos(a) * 40, 20, -Math.sin(a) * 40, 0.16);
    if (now > p.hitT) {
      p.hitT = now + 100;
      for (const tg of this.targets()) {
        if (tg === p.owner || !this.live(tg)) continue;
        if ((tg.x - p.x) ** 2 + (tg.z - p.z) ** 2 < (FIRE.small + HIT_R) ** 2) tg.onBurn(FIRE.damage, p.owner);
      }
      for (const b of this.game.barrels) if (!b.dead && (b.x - p.x) ** 2 + (b.z - p.z) ** 2 < 18 * 18) this.game.shootBarrel(b);
    }
    return true;
  }

  dispose() {
    this.shots.forEach(p => this.drop(p));
    this.mines.forEach(m => this.drop(m));
    this.shots = []; this.mines = []; this.fires = [];
  }
}
