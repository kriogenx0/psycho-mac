// Psycho, native web edition: boot, render loop, camera, input and HUD.

import * as THREE from 'three';
import { CHEST } from './consts.js';
import { setupRenderer, setupSky, setupSun, aimSun, Post, LampLights } from './look.js';
import { World, loadImage } from './world.js';
import { FX } from './fx.js';
import { Game, DUDE_WEAPONS } from './game.js';
import { MINE_LABEL } from './weapons.js';
import { MODES, modeByKey } from './goals.js';
import { setPalette } from './rig.js';

// Keys 1-9 and 0 pick the classic weapon slots (CDude::WeaponType).
const SLOTS = DUDE_WEAPONS.filter(w => !w.hidden);
const WEAPON_ORDER = SLOTS.map(w => w.id);
const SUN = new THREE.Vector3(-0.62, 0.72, 0.30).normalize();   // tools/forge/scene.py SUN
const VIEW_H = 400;   // world units of screen height, as the classic 480-line view
import { unlockAudio, setMuted, isMuted } from './audio.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);

const state = {
  data: null, pal: null, assets: null,
  renderer: null, scene: null, camera: null, sun: null,
  world: null, fx: null, game: null,
  running: false, paused: false,
  zoom: 1, mouse: { x: 0, y: 0, inside: false }, keys: new Set(), fire: false, nade: false,
  touch: null,
  faded: [],
};

async function boot() {
  const r = await fetch('data/game.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('game data missing (' + r.status + ')');
  const data = await r.json();
  state.data = data;
  state.pal = data.palette.map(([r, g, b]) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace));
  setPalette(state.pal);
  const want = data.maps.findIndex(m => m.name === params.get('map'));
  state.mapIdx = want >= 0 ? want : 0;
  state.mode = modeByKey(params.get('mode'));
  state.vehBuf = data.vehicles ? await fetch('data/' + data.vehicles.file).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null) : null;
  await loadMap(state.mapIdx);
  renderLevels();

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  setupRenderer(renderer);
  $('#view').appendChild(renderer.domElement);
  state.renderer = renderer;

  const scene = new THREE.Scene();
  state.scene = scene;
  // The classic view: orthographic, looking north and down at 45 degrees.
  state.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 6000);
  state.post = new Post(renderer, scene, state.camera);
  if (params.get('post') === '0') state.post.enabled = false;

  setupSky(renderer, scene);
  const sun = setupSun(scene);
  state.sun = sun;
  state.lampLights = new LampLights(scene);

  bindInput();
  window.addEventListener('resize', resize);
  resize();
  buildLevel();
  $('#loading').hidden = true;
  $('#title').hidden = false;
  $('#play').focus();
  window.__psycho = state;   // for tests and the console
  if (params.get('autostart') === '1') start();
  requestAnimationFrame(loop);
}

// A map's textures and scene, loaded on first use and kept.
const mapCache = new Map();
async function loadMap(idx) {
  if (!mapCache.has(idx)) {
    const plan = state.data.maps[idx];
    const tl = new THREE.TextureLoader();
    const opt = (p) => p ? tl.loadAsync('data/' + p).catch(() => null) : Promise.resolve(null);
    mapCache.set(idx, Promise.all([
      tl.loadAsync('data/' + plan.hd_ground),
      fetch('data/' + plan.scene.file).then(r => { if (!r.ok) throw new Error('scene missing'); return r.arrayBuffer(); }),
      loadImage('data/' + plan.terrain),
      opt(plan.ground_normal), opt(plan.ground_rough),
      ...(plan.scene.signs || []).map(opt),
    ]).then(([ground, sceneBuf, terrain, groundN, groundR, ...signs]) =>
      ({ ground, sceneBuf, terrain, groundN, groundR, signs, vehBuf: state.vehBuf })));
  }
  state.assets = await mapCache.get(idx);
  state.mapIdx = idx;
}

// The title card's level list.
function renderLevels() {
  const plan = state.data.maps[state.mapIdx];
  $('#level-name').textContent = plan.title;
  $('#level-brief').textContent = plan.briefing;
  const box = $('#levels');
  box.hidden = state.data.maps.length < 2;
  box.innerHTML = '';
  state.data.maps.forEach((m, i) => {
    const b = document.createElement('button');
    b.className = 'lvl' + (i === state.mapIdx ? ' on' : '');
    b.textContent = m.title;
    b.addEventListener('click', () => pickLevel(i));
    box.appendChild(b);
  });
  // The scoring modes (CRealm::ScoringMode), as the classic challenge levels.
  const modes = $('#modes');
  modes.innerHTML = '';
  for (const m of MODES) {
    const b = document.createElement('button');
    b.className = 'lvl' + (m === state.mode ? ' on' : '');
    b.textContent = m.label;
    b.addEventListener('click', () => { state.mode = m; renderLevels(); });
    modes.appendChild(b);
  }
  $('#mode-goal').textContent = state.mode.goal({ goal: { value: 80 }, goals: { killsGoal: 'all the hostiles' } }).replace('Kill all the hostiles people', 'Kill all the hostiles');
}

async function pickLevel(i) {
  if (i === state.mapIdx && state.world) return;
  $('#play').disabled = true;
  await loadMap(i);
  buildLevel();
  renderLevels();
  $('#play').disabled = false;
  $('#play').focus();
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  state.renderer.setSize(w, h);
  if (state.post) state.post.setSize(w, h, state.renderer.getPixelRatio());
  // Same street height in view as the classic 480 lines; tall screens see
  // at least 400 units across.
  let vh = VIEW_H * state.zoom;
  if (w / h * vh < 400 * state.zoom) vh = 400 * state.zoom * h / w;
  const vw = vh * w / h;
  const c = state.camera;
  c.left = -vw / 2; c.right = vw / 2; c.top = vh / 2; c.bottom = -vh / 2;
  c.updateProjectionMatrix();
  if (state.fx) state.fx.setScale(h * state.renderer.getPixelRatio() / vh);
}

function buildLevel() {
  if (state.game) { state.game.dispose(); state.game = null; }
  if (state.world) { state.scene.remove(state.world.group); }
  if (state.fx) { state.scene.remove(state.fx.points); state.fx.decals.forEach(d => state.scene.remove(d)); state.fx.lights.forEach(l => state.scene.remove(l)); }
  state.faded = [];
  const plan = state.data.maps[state.mapIdx];
  state.world = new World(state.scene, state.data, plan, state.assets);
  state.world.vehicles = state.assets.vehBuf ? state.world.buildVehicles(state.assets.vehBuf, state.data.vehicles) : {};
  state.fx = new FX(state.scene);
  resize();
}

function start() {
  unlockAudio();
  const plan = state.data.maps[state.mapIdx];
  buildLevel();
  state.game = new Game(state.scene, state.data, state.pal, state.world, state.fx, plan, state.mode);
  state.game.god = params.get('god') === '1';
  $('#title').hidden = true; $('#over').hidden = true; $('#pause').hidden = true;
  $('#hud').hidden = false;
  state.running = true; state.paused = false;
  state.fire = false; state.nade = false;
  state.game.say(plan.title + ': ' + state.mode.goal(state.game).toLowerCase(), 5000);
  snapCamera();
  updateHud(true);
}

function pause(on) {
  if (!state.running || (state.game && state.game.over)) return;
  state.paused = on;
  $('#pause').hidden = !on;
  $('#mute').textContent = isMuted() ? 'Sound: off' : 'Sound: on';
  state.fire = false;
}

// --- input -------------------------------------------------------------------

function bindInput() {
  const keyMap = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, ShiftLeft: 1, ShiftRight: 1, KeyX: 1, KeyE: 1 };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' || e.code === 'KeyP') { if (state.running) pause(!state.paused); e.preventDefault(); return; }
    if (!state.running || state.paused) {
      if (e.code === 'Enter' && !$('#title').hidden) start();
      return;
    }
    if (e.code === 'Enter') state.finish = true;
    if (keyMap[e.code]) { state.keys.add(e.code); e.preventDefault(); }
    const m = /^Digit(\d)$/.exec(e.code);
    if (m) { const n = (Number(m[1]) + 9) % 10; if (WEAPON_ORDER[n]) state.game.player.setWeapon(WEAPON_ORDER[n]); }
    if (e.code === 'KeyB') state.detonate = true;
    if (e.code === 'KeyQ' || e.code === 'Tab') { cycleWeapon(1); e.preventDefault(); }
    if (e.code === 'KeyG' || e.code === 'Space') { state.nade = true; e.preventDefault(); }
    if (e.code === 'KeyC' && !e.repeat) { state.duck = true; e.preventDefault(); }
    if (e.code === 'Equal' || e.code === 'NumpadAdd') { state.zoom = Math.max(0.6, state.zoom - 0.1); resize(); }
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') { state.zoom = Math.min(1.5, state.zoom + 0.1); resize(); }
  });
  window.addEventListener('keyup', (e) => state.keys.delete(e.code));
  window.addEventListener('blur', () => { state.keys.clear(); state.fire = false; if (state.running && !state.game.over) pause(true); });
  const view = $('#view');
  view.addEventListener('mousemove', (e) => { state.mouse.x = e.clientX; state.mouse.y = e.clientY; state.mouse.inside = true; });
  view.addEventListener('mousedown', (e) => {
    unlockAudio();
    if (!state.running || state.paused) return;
    if (e.button === 0) state.fire = true;
    if (e.button === 2) state.nade = true;
  });
  window.addEventListener('mouseup', (e) => { if (e.button === 0) state.fire = false; });
  view.addEventListener('contextmenu', (e) => e.preventDefault());
  view.addEventListener('wheel', (e) => {
    if (e.ctrlKey) return;
    if (Math.abs(e.deltaY) > 0) {
      if (e.shiftKey) cycleWeapon(e.deltaY > 0 ? 1 : -1);
      else { state.zoom = Math.max(0.6, Math.min(1.5, state.zoom + Math.sign(e.deltaY) * 0.08)); resize(); }
    }
    e.preventDefault();
  }, { passive: false });

  $('#play').addEventListener('click', start);
  $('#again').addEventListener('click', start);
  $('#next').addEventListener('click', async () => { await loadMap(state.mapIdx + 1); renderLevels(); start(); });
  $('#resume').addEventListener('click', () => pause(false));
  $('#restart').addEventListener('click', start);
  $('#mute').addEventListener('click', () => { setMuted(!isMuted()); $('#mute').textContent = isMuted() ? 'Sound: off' : 'Sound: on'; });
  $('#quit').addEventListener('click', toTitle);
  $('#over-quit').addEventListener('click', toTitle);
  $('#pause-btn').addEventListener('click', () => pause(true));
  bindTouch();
}

function toTitle() {
  state.running = false; state.paused = false;
  $('#pause').hidden = true; $('#over').hidden = true; $('#hud').hidden = true;
  $('#title').hidden = false;
}

function cycleWeapon(dir) {
  const p = state.game.player;
  let i = WEAPON_ORDER.indexOf(p.weapon);
  if (i < 0) i = 1;   // double barrel: next after the shotgun slot
  for (let k = 0; k < WEAPON_ORDER.length; k++) {
    i = (i + dir + WEAPON_ORDER.length) % WEAPON_ORDER.length;
    if (p.canUse(WEAPON_ORDER[i])) break;
  }
  p.setWeapon(WEAPON_ORDER[i]);
}

// Twin sticks on touch screens: left half moves, right half aims and fires.
function bindTouch() {
  const view = $('#view');
  const sticks = {};
  const knob = { move: $('#stick-move'), aim: $('#stick-aim') };
  const show = (k, s) => {
    const el = knob[k];
    if (!s) { el.hidden = true; return; }
    el.hidden = false;
    el.style.left = s.ox + 'px'; el.style.top = s.oy + 'px';
    el.firstElementChild.style.transform = `translate(${s.dx}px, ${s.dy}px)`;
  };
  view.addEventListener('touchstart', (e) => {
    unlockAudio();
    document.body.classList.add('touch');
    if (!state.running || state.paused) return;
    for (const t of e.changedTouches) {
      const k = t.clientX < window.innerWidth / 2 ? 'move' : 'aim';
      if (sticks[k]) continue;
      sticks[k] = { id: t.identifier, ox: t.clientX, oy: t.clientY, dx: 0, dy: 0 };
      show(k, sticks[k]);
    }
    e.preventDefault();
  }, { passive: false });
  view.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) for (const k in sticks) {
      const s = sticks[k];
      if (s.id !== t.identifier) continue;
      let dx = t.clientX - s.ox, dy = t.clientY - s.oy;
      const d = Math.hypot(dx, dy), max = 60;
      if (d > max) { dx *= max / d; dy *= max / d; }
      s.dx = dx; s.dy = dy;
      show(k, s);
    }
    e.preventDefault();
  }, { passive: false });
  const end = (e) => {
    for (const t of e.changedTouches) for (const k in sticks) if (sticks[k].id === t.identifier) { delete sticks[k]; show(k, null); }
  };
  view.addEventListener('touchend', end);
  view.addEventListener('touchcancel', end);
  state.touch = sticks;
  $('#t-nade').addEventListener('touchstart', (e) => { state.nade = true; e.preventDefault(); }, { passive: false });
  $('#t-weapon').addEventListener('touchstart', (e) => { if (state.game) cycleWeapon(1); e.preventDefault(); }, { passive: false });
  $('#t-duck').addEventListener('touchstart', (e) => { state.duck = true; e.preventDefault(); }, { passive: false });
}

const ray = new THREE.Raycaster();
const aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -CHEST);
const v2 = new THREE.Vector2(), v3 = new THREE.Vector3();

function readInput() {
  const k = state.keys, p = state.game.player;
  let x = 0, z = 0;
  if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
  if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
  if (k.has('KeyW') || k.has('ArrowUp')) z -= 1;
  if (k.has('KeyS') || k.has('ArrowDown')) z += 1;
  let aim = null, fire = state.fire;
  const t = state.touch || {};
  if (t.move) { x = t.move.dx / 60; z = t.move.dy / 60; }
  if (t.aim) {
    const d = Math.hypot(t.aim.dx, t.aim.dy);
    if (d > 8) {
      aim = { x: p.x + t.aim.dx / d * 220, z: p.z + t.aim.dy / d * 220 };
      fire = d > 30;
    }
  } else if (state.mouse.inside && !document.body.classList.contains('touch')) {
    v2.set(state.mouse.x / window.innerWidth * 2 - 1, -(state.mouse.y / window.innerHeight) * 2 + 1);
    ray.setFromCamera(v2, state.camera);
    if (ray.ray.intersectPlane(aimPlane, v3)) aim = { x: v3.x, z: v3.z };
  }
  const nade = state.nade, finish = state.finish, duck = state.duck, detonate = state.detonate;
  state.nade = false; state.finish = false; state.duck = false; state.detonate = false;
  return { move: { x, z }, aim, fire, throwNade: nade, finish, duck, detonate, execute: k.has('KeyX') || k.has('KeyE'),
    run: k.has('ShiftLeft') || k.has('ShiftRight') };
}

// --- camera --------------------------------------------------------------------

const camTarget = new THREE.Vector3();
function camOffset() { return new THREE.Vector3(0, 1500, 1500); }   // 45 degrees, from the south

function snapCamera() {
  const p = state.game.player;
  camTarget.set(p.x, 0, p.z);
  state.camera.position.copy(camTarget).add(camOffset());
  state.camera.lookAt(camTarget);
}

function updateCamera(dt, input) {
  const p = state.game.player;
  // Lead a little towards where the player aims.
  let lx = 0, lz = 0;
  if (input.aim) {
    lx = (input.aim.x - p.x) * 0.2; lz = (input.aim.z - p.z) * 0.2;
    const l = Math.hypot(lx, lz);
    if (l > 80) { lx *= 80 / l; lz *= 80 / l; }
  }
  const k = 1 - Math.exp(-dt * 8);
  camTarget.x += (p.x + lx - camTarget.x) * k;
  camTarget.z += (p.z + lz - camTarget.z) * k;
  const s = state.fx.shake;
  state.camera.position.copy(camTarget).add(camOffset());
  if (s > 0) state.camera.position.add(new THREE.Vector3((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s));
  state.camera.lookAt(camTarget);
  // Sun follows the action so the shadow map covers it.
  aimSun(state.sun, camTarget); if (state.world) state.lampLights.update(camTarget, state.world.lamps);
  fadeOccluders(p);
}

// See-through walls: anything between the camera and the player fades.
const occRay = new THREE.Raycaster();
function fadeOccluders(p) {
  for (const m of state.faded) setFade(m, false);
  state.faded = [];
  const dir = new THREE.Vector3(0, -1, -1).normalize();
  const hits = [];
  for (const y of [10, 40, 70]) {
    const head = new THREE.Vector3(p.x, y, p.z);
    occRay.set(head.clone().addScaledVector(dir, -2000), dir);
    occRay.far = 2000 - 12;
    hits.push(...occRay.intersectObjects(state.world.objects, false));
  }
  for (const h of hits) {
    if (h.object.userData.group === 'border') continue;
    if (!state.faded.includes(h.object)) { state.faded.push(h.object); setFade(h.object, true); }
  }
}
function setFade(m, on) {
  const mats = Array.isArray(m.material) ? m.material : [m.material];
  for (const x of mats) { x.transparent = on; x.opacity = on ? 0.28 : 1; x.depthWrite = !on; }
}

// --- HUD -------------------------------------------------------------------------

let lastHud = 0;
function updateHud(force) {
  const g = state.game;
  if (!g) return;
  const now = performance.now();
  if (!force && !g.hudDirty && now - lastHud < 250) return;
  lastHud = now;
  g.hudDirty = false;
  const p = g.player;
  $('#hp-fill').style.width = Math.max(0, p.hp / p.maxHp * 100) + '%';
  $('#hp-fill').classList.toggle('low', p.hp < p.maxHp * 0.25);
  $('#hp-num').textContent = Math.max(0, Math.ceil(p.hp / p.maxHp * 100)) + '%';
  $('#score').innerHTML = g.goals.hud().map(([l, v]) => `<div><span class="lbl">${l}</span><b>${v}</b></div>`).join('');
  // The weapons you have (or have ammo for), as the classic status bar.
  $('#weapons').innerHTML = SLOTS.map((w, i) => {
    let label = w.label, id = w.id;
    if (id === 'shotgun' && p.weapon === 'double') { id = 'double'; label = 'Double barrel'; }
    if (id === 'mine') label = MINE_LABEL[p.mineKind];
    const owned = !w.has || p.has[w.has];
    if (!owned && !(w.ammo && p.stock[w.ammo] > 0)) return '';
    const ammo = w.ammo ? p.stock[w.ammo] : '∞';
    return `<div class="w${p.weapon === id ? ' on' : ''}${p.canUse(id) ? '' : ' empty'}"><b>${(i + 1) % 10}</b> ${label}<span>${ammo}</span></div>`;
  }).join('') + (p.stock.kevlar > 0 ? `<div class="w"><b>&nbsp;</b> Kevlar<span>${p.stock.kevlar}</span></div>` : '');
  $('#msgs').innerHTML = g.messages.slice(-3).map(m => `<div>${m.text}</div>`).join('');
}

function showOver(kind) {
  const g = state.game;
  state.running = false;
  $('#hud').hidden = true;
  $('#over').hidden = false;
  $('#over-title').textContent = kind === 'won' ? 'Level complete' : kind === 'timeup' ? "Time's up" : 'You died';
  $('#over').className = 'screen ' + kind;
  const secs = Math.round(g.time / 1000);
  const acc = g.stats.shots ? Math.round(100 * g.stats.hits / g.stats.shots) : 0;
  const sum = g.goals.summary();
  $('#over-stats').innerHTML = (sum ? `<div><b>${sum[1]}</b> ${sum[0].toLowerCase()}</div>` : '') +
    `<div><b>${g.killed()}/${g.hostiles}</b> hostiles</div><div><b>${g.people.filter(q => !q.hostile && q.counted).length}</b> civilians</div><div><b>${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}</b> time</div><div><b>${acc}%</b> accuracy</div>`;
  $('#again').textContent = kind === 'won' ? 'Play again' : 'Try again';
  const hasNext = kind === 'won' && state.mapIdx + 1 < state.data.maps.length;
  $('#next').hidden = !hasNext;
  if (hasNext) { $('#next').focus(); return; }
  $('#again').focus();
}

// --- loop -------------------------------------------------------------------------

let last = performance.now();
let fpsT = 0, fpsN = 0;
function loop(now) {
  requestAnimationFrame(loop);
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (params.get('fixed')) dt = 1 / 30;   // deterministic steps for tests
  const g = state.game;
  if (g && state.running && !state.paused) {
    const input = readInput();
    g.update(dt * 1000, input);
    state.fx.update(dt);
    updateCamera(dt, input);
    updateHud(false);
    $('#hurt').style.opacity = Math.min(0.6, g.hurtFlash * 0.6);
    if (g.over) showOver(g.over);
  } else if (g && !state.running) {
    // Behind the menus: keep effects settling.
    state.fx.update(dt);
  } else if (!g && state.world) {
    // Title screen: a slow fly-around of the street.
    const w = state.world, a = now / 1000 * 0.08;
    camTarget.set(w.W / 2, 0, w.D / 2);
    camTarget.set(w.W / 2 + Math.cos(a) * 300, 0, w.D / 2 + Math.sin(a) * 260);
    state.camera.position.copy(camTarget).add(camOffset());
    state.camera.lookAt(camTarget);
    aimSun(state.sun, camTarget); if (state.world) state.lampLights.update(camTarget, state.world.lamps);
  } else return;
  state.post.render(state.renderer, state.scene, state.camera);
  fpsN++; fpsT += dt;
  if (fpsT > 1) { state.fps = Math.round(fpsN / fpsT); fpsN = 0; fpsT = 0; }
}

boot().catch((e) => {
  console.error(e);
  $('#loading').textContent = 'Could not start: ' + e.message;
});
