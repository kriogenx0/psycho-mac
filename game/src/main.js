// Psycho, native web edition: boot, render loop, camera, input and HUD.

import * as THREE from 'three';
import { CHEST } from './consts.js';
import { World } from './world.js';
import { FX } from './fx.js';
import { Game, WEAPONS, WEAPON_ORDER } from './game.js';
import { unlockAudio, setMuted, isMuted } from './audio.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);

const state = {
  data: null, pal: null, groundTex: null,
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
  const plan = data.maps[0];
  state.groundTex = await new THREE.TextureLoader().loadAsync('data/' + plan.ground_image);
  $('#level-name').textContent = plan.title;
  $('#level-brief').textContent = plan.briefing;

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  $('#view').appendChild(renderer.domElement);
  state.renderer = renderer;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9cc3de);
  scene.fog = new THREE.Fog(0x9cc3de, 1400, 2600);
  state.scene = scene;
  state.camera = new THREE.PerspectiveCamera(40, 1, 5, 5000);

  scene.add(new THREE.HemisphereLight(0xdfeeff, 0x4e5a38, 1.6));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -650; sc.right = 650; sc.top = 650; sc.bottom = -650; sc.near = 10; sc.far = 2400;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.6;
  scene.add(sun); scene.add(sun.target);
  state.sun = sun;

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

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  state.renderer.setSize(w, h);
  state.camera.aspect = w / h;
  // Keep about the same amount of street in view on wide and tall screens.
  state.camera.fov = w / h < 1 ? 55 : 40;
  state.camera.updateProjectionMatrix();
  if (state.fx) state.fx.setScale(h * state.renderer.getPixelRatio() / (2 * Math.tan(state.camera.fov * Math.PI / 360)));
}

function buildLevel() {
  if (state.game) { state.game.dispose(); state.game = null; }
  if (state.world) { state.scene.remove(state.world.group); }
  if (state.fx) { state.scene.remove(state.fx.points); state.fx.decals.forEach(d => state.scene.remove(d)); state.fx.lights.forEach(l => state.scene.remove(l)); }
  state.faded = [];
  const plan = state.data.maps[0];
  state.world = new World(state.scene, state.data, state.pal, plan, state.groundTex);
  state.fx = new FX(state.scene);
  resize();
}

function start() {
  unlockAudio();
  const plan = state.data.maps[0];
  buildLevel();
  state.game = new Game(state.scene, state.data, state.pal, state.world, state.fx);
  state.game.god = params.get('god') === '1';
  $('#title').hidden = true; $('#over').hidden = true; $('#pause').hidden = true;
  $('#hud').hidden = false;
  state.running = true; state.paused = false;
  state.fire = false; state.nade = false;
  state.game.say(plan.title + ': clear the street');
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
  const keyMap = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, ShiftLeft: 1, ShiftRight: 1 };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' || e.code === 'KeyP') { if (state.running) pause(!state.paused); e.preventDefault(); return; }
    if (!state.running || state.paused) {
      if (e.code === 'Enter' && !$('#title').hidden) start();
      return;
    }
    if (keyMap[e.code]) { state.keys.add(e.code); e.preventDefault(); }
    const n = { Digit1: 0, Digit2: 1, Digit3: 2 }[e.code];
    if (n !== undefined) state.game.player.setWeapon(WEAPON_ORDER[n]);
    if (e.code === 'KeyQ' || e.code === 'Tab') { cycleWeapon(1); e.preventDefault(); }
    if (e.code === 'KeyG' || e.code === 'Space') { state.nade = true; e.preventDefault(); }
    if (e.code === 'Equal' || e.code === 'NumpadAdd') state.zoom = Math.max(0.55, state.zoom - 0.1);
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') state.zoom = Math.min(1.6, state.zoom + 0.1);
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
      else state.zoom = Math.max(0.55, Math.min(1.6, state.zoom + Math.sign(e.deltaY) * 0.08));
    }
    e.preventDefault();
  }, { passive: false });

  $('#play').addEventListener('click', start);
  $('#again').addEventListener('click', start);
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
  for (let k = 0; k < WEAPON_ORDER.length; k++) {
    i = (i + dir + WEAPON_ORDER.length) % WEAPON_ORDER.length;
    if (p.ammo[WEAPONS[WEAPON_ORDER[i]].ammo] > 0) break;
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
  const nade = state.nade;
  state.nade = false;
  return { move: { x, z }, aim, fire, throwNade: nade, walk: k.has('ShiftLeft') || k.has('ShiftRight') };
}

// --- camera --------------------------------------------------------------------

const camTarget = new THREE.Vector3();
function camOffset() { return new THREE.Vector3(0, 520 * state.zoom, 400 * state.zoom); }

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
    lx = (input.aim.x - p.x) * 0.25; lz = (input.aim.z - p.z) * 0.25;
    const l = Math.hypot(lx, lz);
    if (l > 120) { lx *= 120 / l; lz *= 120 / l; }
  }
  const k = 1 - Math.exp(-dt * 6);
  camTarget.x += (p.x + lx - camTarget.x) * k;
  camTarget.z += (p.z + lz - camTarget.z) * k;
  const s = state.fx.shake;
  state.camera.position.copy(camTarget).add(camOffset());
  if (s > 0) state.camera.position.add(new THREE.Vector3((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s));
  state.camera.lookAt(camTarget);
  // Sun follows the action so the shadow map covers it.
  state.sun.position.set(camTarget.x - 380, 900, camTarget.z - 520);
  state.sun.target.position.copy(camTarget);
  fadeOccluders(p);
}

// See-through walls: anything between the camera and the player fades.
const occRay = new THREE.Raycaster();
function fadeOccluders(p) {
  for (const m of state.faded) setFade(m, false);
  state.faded = [];
  const head = new THREE.Vector3(p.x, 40, p.z);
  const dir = head.clone().sub(state.camera.position);
  const len = dir.length();
  occRay.set(state.camera.position, dir.normalize());
  occRay.far = len - 15;
  const hits = occRay.intersectObjects(state.world.group.children, false);
  for (const h of hits) {
    if (h.object.geometry.type === 'PlaneGeometry') continue;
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
  $('#hp-fill').classList.toggle('low', p.hp < 30);
  $('#hp-num').textContent = Math.ceil(p.hp);
  const left = g.enemies.filter(e => !e.dead).length;
  $('#hostiles').textContent = left;
  $('#kills').textContent = g.stats.kills;
  $('#weapons').innerHTML = WEAPON_ORDER.map((w, i) => {
    const W = WEAPONS[w], n = p.ammo[W.ammo];
    return `<div class="w${p.weapon === w ? ' on' : ''}${n <= 0 ? ' empty' : ''}"><b>${i + 1}</b> ${W.label}<span>${n}</span></div>`;
  }).join('');
  $('#msgs').innerHTML = g.messages.slice(-3).map(m => `<div>${m.text}</div>`).join('');
}

function showOver(kind) {
  const g = state.game;
  state.running = false;
  $('#hud').hidden = true;
  $('#over').hidden = false;
  $('#over-title').textContent = kind === 'won' ? 'Street cleared' : 'You died';
  $('#over').className = 'screen ' + kind;
  const secs = Math.round(g.time / 1000);
  const acc = g.stats.shots ? Math.round(100 * g.stats.hits / g.stats.shots) : 0;
  $('#over-stats').innerHTML =
    `<div><b>${g.stats.kills}/${g.total}</b> hostiles</div><div><b>${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}</b> time</div><div><b>${acc}%</b> accuracy</div>`;
  $('#again').textContent = kind === 'won' ? 'Play again' : 'Try again';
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
    g.update(dt, input);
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
    state.camera.position.set(w.W / 2 + Math.cos(a) * 760, 520, w.D / 2 + Math.sin(a) * 760);
    state.camera.lookAt(camTarget);
    state.sun.position.set(camTarget.x - 380, 900, camTarget.z - 520);
    state.sun.target.position.copy(camTarget);
  } else return;
  state.renderer.render(state.scene, state.camera);
  fpsN++; fpsT += dt;
  if (fpsT > 1) { state.fps = Math.round(fpsN / fpsT); fpsN = 0; fpsT = 0; }
}

boot().catch((e) => {
  console.error(e);
  $('#loading').textContent = 'Could not start: ' + e.message;
});
