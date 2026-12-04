// Game rules: the player, hostiles, weapons, grenades, pickups and barrels.

import * as THREE from 'three';
import { SZ, CHEST, PERSON_R, UNIT } from './consts.js';
import { Rig, propMesh } from './rig.js';
import { makeBarrel } from './world.js';
import { sfx } from './audio.js';

export const WEAPONS = {
  machinegun: { label: 'Machine gun', ammo: 'bullets', delay: 95, pellets: 1, spread: 0.035, dmg: 13, range: 650, sound: 'gun', prop: 'machinegun' },
  shotgun:    { label: 'Shotgun', ammo: 'shells', delay: 620, pellets: 8, spread: 0.16, dmg: 10, range: 380, sound: 'shotgun', prop: 'shotgun' },
  grenade:    { label: 'Grenades', ammo: 'grenades', delay: 650, throw: true, prop: 'machinegun' },
};
export const WEAPON_ORDER = ['machinegun', 'shotgun', 'grenade'];

const ENEMY_KINDS = [
  { family: 'cop', weapon: 'pistol', hp: 45, dmg: 7, delay: 750, burst: 1, spread: 0.10, speed: 95 },
  { family: 'gnr', weapon: 'shotgun', hp: 55, dmg: 5, delay: 1300, burst: 1, pellets: 5, spread: 0.17, speed: 90, range: 300 },
  { family: 'swat', weapon: 'submachine', hp: 80, dmg: 5, delay: 120, burst: 4, spread: 0.12, rest: 1300, speed: 100 },
  { family: 'man', weapon: 'pistol', hp: 35, dmg: 6, delay: 900, burst: 1, spread: 0.13, speed: 105 },
  { family: 'con', weapon: 'uzi', hp: 50, dmg: 4, delay: 110, burst: 5, spread: 0.15, rest: 1500, speed: 95 },
  { family: 'rockt', weapon: 'autorifle', hp: 70, dmg: 9, delay: 450, burst: 2, spread: 0.08, rest: 900, speed: 85 },
];

const tmpV = new THREE.Vector3();

function angTo(ax, az, bx, bz) { return Math.atan2(bz - az, bx - ax); }
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

class Person {
  constructor(game, x, z, family, scheme, weapon) {
    this.game = game;
    this.x = x; this.z = z;
    this.angle = 0;          // facing (radians, world xz: 0 = +x, pi/2 = +z)
    this.rig = new Rig(game.data, game.pal, family, scheme, weapon);
    game.scene.add(this.rig.group);
    this.anim = 'stand'; this.animT = Math.random() * 2000; this.animLoop = true;
    this.dead = false; this.deadT = 0;
    this.moving = false; this.shootT = -1e9;
    this.hitT = -1e9;
    this.vx = 0; this.vz = 0;   // knockback
  }

  setAnim(name, loop = true) {
    if (this.anim !== name) { this.anim = name; this.animT = 0; this.animLoop = loop; }
  }

  place(dt) {
    // Knockback slides.
    if (this.vx || this.vz) {
      [this.x, this.z] = this.game.world.collide(this.x + this.vx * dt, this.z + this.vz * dt, PERSON_R * 0.6);
      const k = Math.max(0, 1 - 5 * dt);
      this.vx *= k; this.vz *= k;
      if (Math.abs(this.vx) + Math.abs(this.vz) < 2) this.vx = this.vz = 0;
    }
    this.animT += dt * 1000;
    this.rig.pose(this.anim, this.animT, this.animLoop);
    const g = this.rig.group;
    g.position.set(this.x, 0, this.z);
    // Model faces +x; rotation.y = -angle turns +x to (cos a, sin a) in xz.
    g.rotation.y = -this.angle;
  }

  remove() { this.game.scene.remove(this.rig.group); }
}

export class Player extends Person {
  constructor(game, x, z) {
    super(game, x, z, 'main', 0, 'machinegun');
    this.hp = 100; this.maxHp = 100;
    this.armor = 0;
    this.ammo = { bullets: 300, shells: 24, grenades: 6 };
    this.weapon = 'machinegun';
    this.fireT = 0;
    this.speed = 150;
  }

  setWeapon(w) {
    if (this.weapon === w || this.dead) return;
    this.weapon = w;
    const rig = this.rig;
    if (rig.weapon) rig.joints.hand_r.remove(rig.weapon);
    const p = propMesh(this.game.data, WEAPONS[w].throw ? 'grenade' : WEAPONS[w].prop, this.game.pal, rig.weapon.material);
    p.matrixAutoUpdate = false;
    p.matrix.fromArray(this.game.data.hand_to_weapon.flat()).transpose();
    rig.joints.hand_r.add(p);
    rig.weapon = p;
    this.game.hudDirty = true;
  }

  update(dt, input) {
    const g = this.game;
    if (this.dead) {
      this.deadT += dt;
      this.place(dt);
      return;
    }
    // Move (screen relative: the classic camera looks north).
    let mx = input.move.x, mz = input.move.z;
    const ml = Math.hypot(mx, mz);
    if (ml > 1) { mx /= ml; mz /= ml; }
    const sp = this.speed * (input.walk ? 0.5 : 1);
    this.moving = ml > 0.1;
    if (this.moving) {
      [this.x, this.z] = g.world.collide(this.x + mx * sp * dt, this.z + mz * sp * dt, PERSON_R);
    }
    // Aim.
    if (input.aim) this.angle = angTo(this.x, this.z, input.aim.x, input.aim.z);
    else if (this.moving) this.angle = Math.atan2(mz, mx);
    // Fire.
    this.fireT -= dt * 1000;
    const W = WEAPONS[this.weapon];
    if (input.fire && this.fireT <= 0) {
      if (this.ammo[W.ammo] <= 0) {
        sfx.empty();
        this.fireT = 250;
        // Switch to something with ammo.
        const next = WEAPON_ORDER.find(w => this.ammo[WEAPONS[w].ammo] > 0);
        if (next) this.setWeapon(next);
      } else if (W.throw) {
        this.ammo.grenades--;
        this.fireT = W.delay;
        this.shootT = g.time;
        g.throwGrenade(this, input.aim ? input.aim : { x: this.x + Math.cos(this.angle) * 200, z: this.z + Math.sin(this.angle) * 200 });
        this.setAnim('grenade', false);
        g.hudDirty = true;
      } else {
        this.ammo[W.ammo]--;
        this.fireT = W.delay;
        this.shootT = g.time;
        g.fire(this, W.pellets, W.spread, W.dmg, W.range);
        sfx[W.sound](1, 0);
        g.hudDirty = true;
      }
    }
    if (input.throwNade && this.fireT <= 0 && this.ammo.grenades > 0) {
      this.ammo.grenades--;
      this.fireT = 600;
      this.shootT = g.time;
      g.throwGrenade(this, input.aim || { x: this.x + Math.cos(this.angle) * 200, z: this.z + Math.sin(this.angle) * 200 });
      this.setAnim('grenade', false);
      g.hudDirty = true;
    }
    // Animation.
    if (this.anim === 'grenade' && this.animT < 700) { /* finish the throw */ }
    else if (this.moving) {
      // Facing vs moving: run backwards when moving against the aim.
      this.setAnim(g.time - this.shootT < 300 || input.fire ? 'runshoot' : 'run');
    } else if (g.time - this.shootT < 250) this.setAnim('shoot');
    else this.setAnim('stand');
    this.place(dt);
  }

  damage(n, fromX, fromZ, kind) {
    if (this.dead || this.game.god) return;
    if (this.armor > 0) { const a = Math.min(this.armor, n * 0.6); this.armor -= a; n -= a; }
    this.hp -= n;
    this.hitT = this.game.time;
    this.game.hurtFlash = 1;
    if (Math.random() < 0.3) sfx.hurt();
    this.game.hudDirty = true;
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.setAnim(kind === 'blast' ? 'blownup' : 'die', false);
      this.game.fx.bloodPool(this.x, this.z, 22);
      this.game.onPlayerDied();
    }
  }
}

export class Enemy extends Person {
  constructor(game, x, z, kindIdx) {
    const k = ENEMY_KINDS[kindIdx % ENEMY_KINDS.length];
    super(game, x, z, k.family, kindIdx, k.weapon);
    this.k = k;
    this.hp = k.hp;
    this.home = { x, z };
    this.state = 'idle';
    this.target = null;
    this.thinkT = Math.random() * 1000;
    this.burstLeft = 0;
    this.fireT = 500 + Math.random() * 1000;
    this.strafe = Math.random() < 0.5 ? 1 : -1;
    this.lastSeen = null;
    this.angle = Math.random() * Math.PI * 2;
    this.wander = null;
  }

  update(dt) {
    const g = this.game, p = g.player;
    if (this.dead) {
      this.deadT += dt;
      if (this.anim === 'die' && this.animT > 1100 && Math.random() < dt * 0.3 && this.deadT < 6) this.setAnim('writhing');
      else if (this.anim === 'writhing' && this.animT > 1400) this.setAnim('die', false), this.animT = 9999;
      this.place(dt);
      return;
    }
    const dist = Math.hypot(p.x - this.x, p.z - this.z);
    this.thinkT -= dt * 1000;
    if (this.thinkT <= 0) {
      this.thinkT = 180 + Math.random() * 120;
      this.sees = !p.dead && dist < 520 && g.world.clear(this.x, this.z, p.x, p.z, CHEST);
      if (this.sees) { this.lastSeen = { x: p.x, z: p.z }; if (this.state === 'idle') this.alert(); }
      if (Math.random() < 0.1) this.strafe = -this.strafe;
    }
    let mx = 0, mz = 0, speed = this.k.speed;
    if (this.state === 'idle') {
      // Amble around home.
      if (!this.wander || Math.hypot(this.wander.x - this.x, this.wander.z - this.z) < 8 || Math.random() < dt * 0.15) {
        const a = Math.random() * Math.PI * 2, r = Math.random() * 70;
        this.wander = Math.random() < 0.4 ? null : { x: this.home.x + Math.cos(a) * r, z: this.home.z + Math.sin(a) * r };
      }
      if (this.wander) {
        mx = this.wander.x - this.x; mz = this.wander.z - this.z;
        speed *= 0.35;
      }
    } else if (!p.dead) {
      const want = this.k.range || 230;
      if (this.sees) {
        const ux = (p.x - this.x) / dist, uz = (p.z - this.z) / dist;
        if (dist > want + 40) { mx = ux; mz = uz; }
        else if (dist < want * 0.55) { mx = -ux; mz = -uz; }
        mx += -uz * this.strafe * 0.8; mz += ux * this.strafe * 0.8;
        this.angle = angTo(this.x, this.z, p.x, p.z);
      } else if (this.lastSeen) {
        mx = this.lastSeen.x - this.x; mz = this.lastSeen.z - this.z;
        if (Math.hypot(mx, mz) < 12) { this.lastSeen = null; this.lostT = g.time; }
      } else if (g.time - (this.lostT || 0) > 3000) {
        // Hunt: head towards the player's rough position.
        mx = p.x - this.x; mz = p.z - this.z;
        speed *= 0.7;
      }
    }
    // Hit stun.
    if (g.time - this.hitT < 220) { mx = mz = 0; }
    const ml = Math.hypot(mx, mz);
    this.moving = ml > 0.01;
    if (this.moving) {
      mx /= ml; mz /= ml;
      this.steer(mx, mz, speed * dt);
      if (!this.sees || this.state === 'idle') this.angle += angDiff(this.angle, Math.atan2(mz, mx)) * Math.min(1, dt * 8);
    }
    // Separation from other people.
    for (const o of g.enemies) {
      if (o === this || o.dead) continue;
      const dx = this.x - o.x, dz = this.z - o.z, d = Math.hypot(dx, dz);
      if (d < PERSON_R * 2 && d > 0.01) { this.x += dx / d * (PERSON_R * 2 - d) * 0.5; this.z += dz / d * (PERSON_R * 2 - d) * 0.5; }
    }
    // Shoot.
    this.fireT -= dt * 1000;
    if (this.state === 'combat' && this.sees && this.fireT <= 0 && !p.dead) {
      const k = this.k;
      g.fire(this, k.pellets || 1, k.spread * (p.moving ? 1.6 : 1), k.dmg * 0.6, 600);
      const pan = Math.max(-1, Math.min(1, (this.x - p.x) / 400));
      const vol = Math.max(0.15, 1 - dist / 900);
      (k.weapon === 'shotgun' ? sfx.shotgun : k.burst > 1 ? sfx.gun : sfx.pistol)(vol * 0.7, pan);
      this.shootT = g.time;
      if (this.burstLeft <= 0) this.burstLeft = k.burst;
      this.burstLeft--;
      this.fireT = this.burstLeft > 0 ? k.delay : (k.rest || k.delay) * (0.8 + Math.random() * 0.6);
    }
    // Animation.
    if (g.time - this.hitT < 260) this.setAnim('shot', false);
    else if (this.moving) this.setAnim(this.state === 'idle' ? 'walk' : (this.sees ? 'runshoot' : 'run'));
    else if (g.time - this.shootT < 300) this.setAnim('shoot');
    else this.setAnim(this.state === 'idle' ? 'idle' : 'stand');
    this.place(dt);
  }

  steer(mx, mz, step) {
    const w = this.game.world;
    for (const off of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8]) {
      const a = Math.atan2(mz, mx) + off * (this.strafe);
      const nx = this.x + Math.cos(a) * step, nz = this.z + Math.sin(a) * step;
      const [cx, cz] = w.collide(nx, nz, PERSON_R);
      if (Math.hypot(cx - this.x, cz - this.z) > step * 0.6) { this.x = cx; this.z = cz; return; }
    }
  }

  alert() {
    if (this.state === 'combat') return;
    this.state = 'combat';
    this.fireT = 800 + Math.random() * 800;
    // Shout to friends nearby.
    for (const o of this.game.enemies) {
      if (o !== this && !o.dead && o.state === 'idle' && Math.hypot(o.x - this.x, o.z - this.z) < 200) {
        o.state = 'combat'; o.lastSeen = { x: this.game.player.x, z: this.game.player.z }; o.fireT = 1200 + Math.random() * 1200;
      }
    }
  }

  damage(n, fromX, fromZ, kind) {
    if (this.dead) return;
    this.hp -= n;
    this.hitT = this.game.time;
    this.lastSeen = { x: this.game.player.x, z: this.game.player.z };
    this.alert();
    const a = angTo(fromX, fromZ, this.x, this.z);
    if (kind === 'blast') { this.vx += Math.cos(a) * 260; this.vz += Math.sin(a) * 260; }
    else { this.vx += Math.cos(a) * 30; this.vz += Math.sin(a) * 30; }
    if (this.hp <= 0) {
      this.dead = true;
      this.angle = a + Math.PI;   // fall away from the shot
      this.setAnim(kind === 'blast' ? 'blownup' : 'die', false);
      this.game.fx.bloodPool(this.x + Math.cos(a) * 20, this.z + Math.sin(a) * 20, 16 + Math.random() * 8);
      const p = this.game.player;
      sfx.scream(Math.max(0.2, 1 - Math.hypot(p.x - this.x, p.z - this.z) / 700), Math.max(-1, Math.min(1, (this.x - p.x) / 400)));
      this.game.onEnemyDied(this);
    }
  }
}

export class Game {
  constructor(scene, data, pal, world, fx) {
    this.scene = scene; this.data = data; this.pal = pal; this.world = world; this.fx = fx;
    this.time = 0;
    this.enemies = [];
    this.pickups = [];
    this.grenades = [];
    this.barrels = [];
    this.stats = { shots: 0, hits: 0, kills: 0 };
    this.messages = [];
    this.hurtFlash = 0;
    this.hudDirty = true;
    this.over = null;  // 'won' | 'dead'
    const plan = world.plan;
    const pt = (q) => [q[0], q[1] * SZ];
    this.player = new Player(this, ...pt(plan.player));
    this.player.angle = -Math.PI / 2;
    plan.enemies.forEach((e, i) => {
      const [x, z] = world.collide(...pt(e), PERSON_R);
      this.enemies.push(new Enemy(this, x, z, i));
    });
    plan.pickups.forEach(([pos, kind, amount]) => this.addPickup(...pt(pos), kind, amount));
    // A few more around the map so the fight can go on.
    [[300, 470, 'shells', 16], [960, 560, 'health', 40], [180, 600, 'bullets', 120], [1100, 980, 'grenades', 4], [460, 990, 'health', 40], [1230, 600, 'shells', 16]]
      .forEach(([x, y, k, a]) => { const [cx, cz] = world.collide(x, y * SZ, 12); this.addPickup(cx, cz, k, a); });
    plan.barrels.forEach(b => this.barrels.push(makeBarrel(world, ...pt(b))));
    [[560, 445], [1240, 455], [720, 640], [100, 560]].forEach(([x, y]) => {
      const [cx, cz] = world.collide(x, y * SZ, 12);
      this.barrels.push(makeBarrel(world, cx, cz));
    });
    this.total = this.enemies.length;
  }

  addPickup(x, z, kind, amount) {
    const name = { health: 'health', bullets: 'ammo', grenades: 'grenadeicon', shells: 'shotshells' }[kind] || 'ammo';
    const m = propMesh(this.data, name, this.pal, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    m.scale.setScalar(UNIT * 1.3);
    m.position.set(x, 4, z);
    this.scene.add(m);
    this.pickups.push({ x, z, kind, amount, mesh: m, phase: Math.random() * 6 });
  }

  say(text) { this.messages.push({ text, t: this.time }); this.hudDirty = true; }

  // Hitscan shot(s) from a person.
  fire(shooter, pellets, spread, dmg, range) {
    const muzzle = shooter.rig.muzzle(tmpV);
    // Make sure the muzzle is up to date even before this frame's render.
    shooter.rig.group.updateMatrixWorld(true);
    shooter.rig.muzzle(muzzle);
    const sx = shooter.x, sz = shooter.z;
    const isPlayer = shooter === this.player;
    if (isPlayer) this.stats.shots++;
    let hitAny = false;
    for (let i = 0; i < pellets; i++) {
      const a = shooter.angle + (Math.random() - 0.5) * 2 * spread;
      const dx = Math.cos(a), dz = Math.sin(a);
      const w = this.world.raycast(sx, sz, dx, dz, range, CHEST);
      let best = w.t, victim = null;
      const targets = isPlayer ? this.enemies : [this.player];
      for (const t of targets) {
        if (t.dead) continue;
        const fx = sx - t.x, fz = sz - t.z;
        const b = fx * dx + fz * dz, c = fx * fx + fz * fz - PERSON_R * PERSON_R;
        const disc = b * b - c;
        if (disc < 0) continue;
        const tt = -b - Math.sqrt(disc);
        if (tt > 0 && tt < best) { best = tt; victim = t; }
      }
      const ex = sx + dx * best, ez = sz + dz * best;
      this.fx.tracer(muzzle.x, muzzle.y, muzzle.z, ex, CHEST, ez);
      if (victim) {
        victim.damage(dmg, sx, sz, 'bullet');
        this.fx.blood(ex, CHEST, ez, dx, dz, 8);
        hitAny = true;
      } else if (w.hit && w.hit.barrel) {
        this.damageBarrel(w.hit, dmg);
        this.fx.sparks(ex, CHEST * 0.5, ez, 5);
      } else if (best < range) {
        this.fx.sparks(ex - dx * 2, CHEST, ez - dz * 2, 5);
        if (Math.random() < 0.15) sfx.ric(0.5);
      }
    }
    if (isPlayer && hitAny) this.stats.hits++;
    this.fx.flash(muzzle.x, muzzle.y, muzzle.z, isPlayer ? 2.5 : 1.8, 0.05);
  }

  damageBarrel(b, n) {
    if (b.dead) return;
    b.hp -= n;
    if (b.hp <= 0) {
      b.dead = true;
      this.world.group.remove(b.mesh);
      setTimeout(() => this.explode(b.x, b.z, 110, 120), 60);
    }
  }

  throwGrenade(who, at) {
    const dx = at.x - who.x, dz = at.z - who.z;
    const d = Math.min(420, Math.max(60, Math.hypot(dx, dz)));
    const a = Math.atan2(dz, dx);
    const flight = 0.55 + d / 900;
    const m = propMesh(this.data, 'grenade', this.pal, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    m.scale.setScalar(UNIT);
    this.scene.add(m);
    const g = 700;
    this.grenades.push({
      x: who.x + Math.cos(a) * 12, y: 50, z: who.z + Math.sin(a) * 12,
      vx: Math.cos(a) * d / flight, vz: Math.sin(a) * d / flight, vy: (0 - 50 + 0.5 * g * flight * flight) / flight,
      g, fuse: 1.7, mesh: m, spin: 0,
    });
    sfx.throw();
  }

  explode(x, z, radius, dmg) {
    this.fx.explosion(x, z);
    const p = this.player;
    sfx.boom(Math.max(0.3, 1 - Math.hypot(p.x - x, p.z - z) / 1200), Math.max(-1, Math.min(1, (x - p.x) / 400)));
    const hurt = (t) => {
      const d = Math.hypot(t.x - x, t.z - z);
      if (d < radius && this.world.clear(x, z, t.x, t.z, 20)) {
        t.damage(dmg * (1 - 0.6 * d / radius), x, z, 'blast');
        if (!t.dead) { const a = Math.atan2(t.z - z, t.x - x); t.vx = (t.vx || 0) + Math.cos(a) * 120; t.vz = (t.vz || 0) + Math.sin(a) * 120; }
      }
    };
    this.enemies.forEach(hurt);
    hurt(p);
    for (const b of this.barrels) {
      if (!b.dead && Math.hypot(b.x - x, b.z - z) < radius) this.damageBarrel(b, 100);
    }
  }

  onEnemyDied(e) {
    this.stats.kills++;
    this.hudDirty = true;
    const left = this.enemies.filter(x => !x.dead).length;
    if (left === 0) {
      this.say('Street cleared');
      setTimeout(() => { if (!this.player.dead) this.over = this.over || 'won'; }, 1800);
    } else if (left <= 3) this.say(left + (left === 1 ? ' hostile left' : ' hostiles left'));
  }

  onPlayerDied() {
    this.hudDirty = true;
    setTimeout(() => { this.over = this.over || 'dead'; }, 1800);
  }

  update(dt, input) {
    this.time += dt * 1000;
    this.player.update(dt, input);
    for (const e of this.enemies) e.update(dt);
    // Pickups.
    const p = this.player;
    this.pickups = this.pickups.filter(k => {
      k.phase += dt * 2;
      k.mesh.rotation.y += dt * 1.5;
      k.mesh.position.y = 4 + Math.sin(k.phase) * 2;
      if (!p.dead && Math.hypot(k.x - p.x, k.z - p.z) < 22) {
        if (k.kind === 'health') {
          if (p.hp >= p.maxHp) return true;
          p.hp = Math.min(p.maxHp, p.hp + k.amount);
          this.say('+' + k.amount + ' health');
        } else {
          p.ammo[k.kind] = (p.ammo[k.kind] || 0) + k.amount;
          this.say('+' + k.amount + ' ' + k.kind);
        }
        sfx.pickup();
        this.scene.remove(k.mesh);
        this.hudDirty = true;
        return false;
      }
      return true;
    });
    // Grenades.
    this.grenades = this.grenades.filter(g => {
      g.vy -= g.g * dt;
      let nx = g.x + g.vx * dt, nz = g.z + g.vz * dt, ny = g.y + g.vy * dt;
      if (this.world.solidAt(nx, nz, 2) && ny < this.world.floorAt(nx, nz)) {
        // Bounce off the side of whatever it hit.
        if (this.world.solidAt(nx, g.z, 2)) g.vx *= -0.45; else g.vz *= -0.45;
        if (this.world.solidAt(g.x, nz, 2) && !this.world.solidAt(nx, g.z, 2)) g.vz *= -0.45;
        nx = g.x; nz = g.z;
        sfx.clink(0.6);
      }
      if (ny < 2) {
        ny = 2;
        if (Math.abs(g.vy) > 60) sfx.clink(0.5);
        g.vy = -g.vy * 0.35; g.vx *= 0.6; g.vz *= 0.6;
      }
      g.x = nx; g.y = ny; g.z = nz;
      g.spin += dt * 10;
      g.mesh.position.set(g.x, g.y, g.z);
      g.mesh.rotation.set(g.spin, 0, g.spin * 0.7);
      g.fuse -= dt;
      if (g.fuse <= 0) {
        this.scene.remove(g.mesh);
        this.explode(g.x, g.z, 120, 140);
        return false;
      }
      return true;
    });
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2.5);
    this.messages = this.messages.filter(m => this.time - m.t < 2500);
  }

  dispose() {
    this.enemies.forEach(e => e.remove());
    this.player.remove();
    this.pickups.forEach(k => this.scene.remove(k.mesh));
    this.grenades.forEach(g => this.scene.remove(g.mesh));
  }
}
