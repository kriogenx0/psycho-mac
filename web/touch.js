// Psycho: on-screen touch controls for phones and tablets.
//
// Twin sticks plus buttons, drawn over the game. Every control works by
// sending the same keyboard events a real keyboard would (WASD to move, arrow
// keys to fire, number keys for weapons), so the engine needs no changes and
// whatever the keyboard is bound to stays the source of truth.
//
// Shown automatically on touch screens. The "Controls" button hides them; a
// real key press hides them too until the screen is touched again.
(function () {
  'use strict';

  // [key, code, keyCode] as a browser reports them. SDL reads `code` for the
  // scancode and `keyCode` for the keycode, which is what the engine uses.
  var K = {
    w: ['w', 'KeyW', 87], a: ['a', 'KeyA', 65], s: ['s', 'KeyS', 83], d: ['d', 'KeyD', 68],
    up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40],
    left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39],
    esc: ['Escape', 'Escape', 27], enter: ['Enter', 'Enter', 13], space: [' ', 'Space', 32],
    ctrl: ['Control', 'ControlLeft', 17], shift: ['Shift', 'ShiftLeft', 16],
    f: ['f', 'KeyF', 70], x: ['x', 'KeyX', 88],
    prev: ['[', 'BracketLeft', 219], next: [']', 'BracketRight', 221]
  };
  for (var n = 0; n <= 9; n++) K[String(n)] = [String(n), 'Digit' + n, 48 + n];

  var WEAPONS = [
    ['1', 'Machine gun'], ['2', 'Shotgun'], ['3', 'Spray cannon'], ['4', 'Grenades'], ['5', 'Rockets'],
    ['6', 'Heatseekers'], ['7', 'Molotovs'], ['8', 'Napalm'], ['9', 'Flamer'], ['0', 'Mines']
  ];

  // ---- Key events -------------------------------------------------------
  var held = {};   // key name -> number of controls holding it
  function emit(type, k) {
    var ev = new KeyboardEvent(type, { key: k[0], code: k[1], bubbles: true, cancelable: true });
    // keyCode/which can't be set through the constructor.
    Object.defineProperty(ev, 'keyCode', { get: function () { return k[2]; } });
    Object.defineProperty(ev, 'which', { get: function () { return k[2]; } });
    ev.psychoTouch = true;
    window.dispatchEvent(ev);
  }
  function press(name) {
    held[name] = (held[name] || 0) + 1;
    if (held[name] === 1) emit('keydown', K[name]);
  }
  function release(name) {
    if (!held[name]) return;
    if (--held[name] === 0) emit('keyup', K[name]);
  }
  function releaseAll() {
    Object.keys(held).forEach(function (name) {
      if (held[name]) { held[name] = 0; emit('keyup', K[name]); }
    });
    sticks.forEach(function (s) { s.reset(); });
    Array.prototype.forEach.call(document.querySelectorAll('.pt-btn.on'), function (b) {
      if (!b.classList.contains('pt-toggle')) b.classList.remove('on');
    });
  }
  // A tap must last at least a frame or two for the engine to notice it.
  function tap(name) { press(name); setTimeout(function () { release(name); }, 90); }

  // ---- Settings ---------------------------------------------------------
  var coarse = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  var touchy = coarse || ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
  var pref = 'auto';   // auto | on | off
  try { pref = localStorage.getItem('psycho.touch') || 'auto'; } catch (e) {}
  function savePref(v) { pref = v; try { localStorage.setItem('psycho.touch', v); } catch (e) {} }
  var keyboardSeen = false;

  // ---- Page tweaks for touch screens ------------------------------------
  if (touchy) {
    var vp = document.querySelector('meta[name=viewport]');
    if (vp) vp.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
    document.documentElement.classList.add('pt-touch');
  }

  var css = [
    'html.pt-touch, html.pt-touch body { overscroll-behavior:none; -webkit-user-select:none; user-select:none; -webkit-touch-callout:none; -webkit-tap-highlight-color:transparent; }',
    'html.pt-touch.pt-playing body { touch-action:none; overflow:hidden; }',
    '#pt { position:fixed; inset:0; pointer-events:none; z-index:5; display:none; font:600 13px/1 system-ui,-apple-system,"Segoe UI",sans-serif; color:#fff;',
    '  padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }',
    '#pt.show { display:block; }',
    '#settings { z-index:7; }',  // the Display panel, when present, sits above the controls
    '@media (max-height:520px) { html.pt-touch body { justify-content:flex-start; } }',
    '#pt * { box-sizing:border-box; -webkit-user-select:none; user-select:none; -webkit-touch-callout:none; }',
    '.pt-zone { position:absolute; bottom:0; height:62%; width:38%; pointer-events:auto; touch-action:none; }',
    '.pt-zone.l { left:0; } .pt-zone.r { right:0; }',
    '.pt-base { position:absolute; width:128px; height:128px; margin:-64px 0 0 -64px; border-radius:50%;',
    '  border:2px solid rgba(255,255,255,.28); background:rgba(0,0,0,.18); transition:opacity .15s; opacity:.55; }',
    '.pt-zone.active .pt-base { opacity:1; transition:none; }',
    '.pt-knob { position:absolute; left:50%; top:50%; width:56px; height:56px; margin:-28px 0 0 -28px; border-radius:50%;',
    '  background:rgba(255,255,255,.35); border:2px solid rgba(255,255,255,.55); }',
    '.pt-zone.r .pt-knob { background:rgba(200,16,46,.55); border-color:rgba(255,120,130,.8); }',
    '.pt-label { position:absolute; left:50%; top:100%; transform:translate(-50%,6px); font-size:11px; letter-spacing:.06em;',
    '  text-transform:uppercase; color:rgba(255,255,255,.45); white-space:nowrap; }',
    '.pt-btn { position:absolute; pointer-events:auto; touch-action:none; display:flex; align-items:center; justify-content:center;',
    '  min-width:52px; height:52px; padding:0 10px; border-radius:26px; background:rgba(0,0,0,.35); border:2px solid rgba(255,255,255,.3);',
    '  color:rgba(255,255,255,.85); text-align:center; }',
    '.pt-btn.on { background:rgba(200,16,46,.7); border-color:rgba(255,140,150,.9); color:#fff; }',
    '.pt-btn.sm { min-width:0; height:36px; border-radius:18px; padding:0 12px; font-size:12px; }',
    '#pt-actions { position:absolute; right:calc(10px + env(safe-area-inset-right)); top:calc(52px + env(safe-area-inset-top)); display:grid;',
    '  grid-template-columns:repeat(3, auto); gap:8px; pointer-events:none; }',
    '#pt-actions .pt-btn { position:static; }',
    '#pt-top { position:absolute; left:calc(8px + env(safe-area-inset-left)); top:calc(8px + env(safe-area-inset-top)); display:flex; gap:6px; pointer-events:none; }',
    '#pt-top .pt-btn { position:static; }',
    '#pt-weapons { position:absolute; left:50%; top:calc(52px + env(safe-area-inset-top)); transform:translateX(-50%); display:none;',
    '  grid-template-columns:repeat(5, auto); gap:6px; pointer-events:none; }',
    '#pt-weapons.open { display:grid; }',
    '#pt-weapons .pt-btn { position:static; height:44px; min-width:64px; font-size:11px; line-height:1.15; flex-direction:column; border-radius:12px; }',
    '#pt-weapons .pt-btn b { font-size:15px; }',
    '#pt-show { position:fixed; left:calc(8px + env(safe-area-inset-left)); top:calc(8px + env(safe-area-inset-top)); z-index:5; display:none;',
    '  font:600 12px/1 system-ui,sans-serif; color:rgba(255,255,255,.7); background:rgba(0,0,0,.4); border:1px solid rgba(255,255,255,.3);',
    '  border-radius:16px; padding:8px 12px; touch-action:manipulation; }',
    '#pt-rotate { position:fixed; inset:0; z-index:6; display:none; align-items:center; justify-content:center; flex-direction:column; gap:10px;',
    '  background:rgba(11,11,12,.92); color:#e8e6e3; font:16px/1.4 system-ui,sans-serif; text-align:center; padding:24px; }',
    '#pt-rotate svg { width:64px; height:64px; }',
    '#pt-rotate small { color:#9a968f; font-size:13px; }',
    '@media (orientation:portrait) { html.pt-touch.pt-playing:not(.pt-rotate-ok) #pt-rotate { display:flex; } }',
    '@media (max-height:420px) { .pt-base { width:112px; height:112px; margin:-56px 0 0 -56px; } .pt-btn { height:46px; min-width:46px; } }'
  ].join('\n');
  var style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);

  // ---- Overlay ----------------------------------------------------------
  var root = document.createElement('div'); root.id = 'pt';
  root.innerHTML =
    '<div class="pt-zone l"><div class="pt-base"><div class="pt-knob"></div><div class="pt-label">Move</div></div></div>' +
    '<div class="pt-zone r"><div class="pt-base"><div class="pt-knob"></div><div class="pt-label">Shoot</div></div></div>' +
    '<div id="pt-actions">' +
      '<div class="pt-btn" data-key="prev" aria-label="Previous weapon">&#9664;</div>' +
      '<div class="pt-btn" data-weapons aria-label="Pick weapon">Guns</div>' +
      '<div class="pt-btn" data-key="next" aria-label="Next weapon">&#9654;</div>' +
      '<div class="pt-btn" data-key="f">Duck</div>' +
      '<div class="pt-btn" data-key="space">Heal</div>' +
      '<div class="pt-btn" data-key="x">Exec</div>' +
    '</div>' +
    '<div id="pt-top">' +
      '<div class="pt-btn sm" data-key="esc">Menu</div>' +
      '<div class="pt-btn sm" data-key="enter">OK</div>' +
      '<div class="pt-btn sm pt-toggle" data-toggle="shift">Walk</div>' +
      '<div class="pt-btn sm" data-hide>Hide controls</div>' +
    '</div>' +
    '<div id="pt-weapons"></div>';
  var wp = root.querySelector('#pt-weapons');
  WEAPONS.forEach(function (w) {
    var b = document.createElement('div');
    b.className = 'pt-btn'; b.dataset.weapon = w[0];
    b.innerHTML = '<b>' + w[0] + '</b>' + w[1];
    wp.appendChild(b);
  });
  var showBtn = document.createElement('button'); showBtn.id = 'pt-show'; showBtn.type = 'button';
  showBtn.textContent = 'Touch controls';
  var rotate = document.createElement('div'); rotate.id = 'pt-rotate';
  rotate.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M20 15a8 8 0 0 1-5 5.5M4 9a8 8 0 0 1 5-5.5"/></svg>' +
    '<div>Turn your phone sideways to play.</div><small>Tap to continue anyway.</small>';

  // ---- Sticks -----------------------------------------------------------
  // 8-way: each 45 degree slice maps to one or two direction keys.
  function Stick(zone, dirs) {
    var base = zone.querySelector('.pt-base'), knob = zone.querySelector('.pt-knob');
    var id = null, ox = 0, oy = 0, on = [];
    var R = 52, DEAD = 0.32;
    function rest() {
      var r = zone.getBoundingClientRect();
      var right = zone.classList.contains('r');
      // Sit the resting stick in from the bottom corner.
      var x = right ? r.width - 110 : 110, y = r.height - 100;
      base.style.left = x + 'px'; base.style.top = y + 'px';
    }
    function setKeys(next) {
      on.forEach(function (k) { if (next.indexOf(k) < 0) release(k); });
      next.forEach(function (k) { if (on.indexOf(k) < 0) press(k); });
      on = next;
    }
    function move(cx, cy) {
      var dx = cx - ox, dy = cy - oy, dist = Math.sqrt(dx * dx + dy * dy);
      var k = dist > R ? R / dist : 1;
      knob.style.transform = 'translate(' + dx * k + 'px,' + dy * k + 'px)';
      if (dist < R * DEAD) { setKeys([]); return; }
      var a = Math.atan2(dy, dx) * 180 / Math.PI;           // 0 = right, 90 = down
      var slice = ((Math.round(a / 45) % 8) + 8) % 8;      // 0..7 clockwise from right
      var map = [[dirs.right], [dirs.right, dirs.down], [dirs.down], [dirs.down, dirs.left],
                 [dirs.left], [dirs.left, dirs.up], [dirs.up], [dirs.up, dirs.right]];
      setKeys(map[slice]);
    }
    zone.addEventListener('pointerdown', function (ev) {
      if (id !== null) return;
      ev.preventDefault();
      id = ev.pointerId;
      try { zone.setPointerCapture(id); } catch (e) {}
      var r = zone.getBoundingClientRect();
      // The stick appears where the thumb lands.
      ox = ev.clientX; oy = ev.clientY;
      base.style.left = (ox - r.left) + 'px'; base.style.top = (oy - r.top) + 'px';
      zone.classList.add('active');
      move(ev.clientX, ev.clientY);
    });
    zone.addEventListener('pointermove', function (ev) {
      if (ev.pointerId !== id) return;
      ev.preventDefault();
      move(ev.clientX, ev.clientY);
    });
    function end(ev) {
      if (ev && ev.pointerId !== id) return;
      reset();
    }
    function reset() {
      id = null; setKeys([]);
      knob.style.transform = '';
      zone.classList.remove('active');
      rest();
    }
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
    zone.addEventListener('lostpointercapture', end);
    this.reset = reset;
    this.rest = rest;
  }
  var sticks = [
    new Stick(root.querySelector('.pt-zone.l'), { up: 'w', down: 's', left: 'a', right: 'd' }),
    new Stick(root.querySelector('.pt-zone.r'), { up: 'up', down: 'down', left: 'left', right: 'right' })
  ];

  // ---- Buttons ----------------------------------------------------------
  function holdButton(b, name) {
    var id = null, t0 = 0;
    b.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      if (id !== null) return;
      id = ev.pointerId; t0 = Date.now();
      try { b.setPointerCapture(id); } catch (e) {}
      b.classList.add('on'); press(name);
    });
    function up(ev) {
      if (ev.pointerId !== id) return;
      id = null;
      var wait = Math.max(0, 90 - (Date.now() - t0));
      setTimeout(function () { b.classList.remove('on'); release(name); }, wait);
    }
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
  }
  Array.prototype.forEach.call(root.querySelectorAll('[data-key]'), function (b) { holdButton(b, b.dataset.key); });
  Array.prototype.forEach.call(root.querySelectorAll('[data-toggle]'), function (b) {
    var name = b.dataset.toggle;
    b.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      if (b.classList.toggle('on')) press(name); else release(name);
    });
  });
  var wBtn = root.querySelector('[data-weapons]');
  wBtn.addEventListener('pointerdown', function (ev) {
    ev.preventDefault();
    wBtn.classList.toggle('on', wp.classList.toggle('open'));
  });
  Array.prototype.forEach.call(wp.children, function (b) {
    b.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      tap(b.dataset.weapon);
      wp.classList.remove('open'); wBtn.classList.remove('on');
    });
  });
  root.querySelector('[data-hide]').addEventListener('pointerdown', function (ev) {
    ev.preventDefault();
    savePref('off'); update();
  });
  showBtn.addEventListener('click', function () {
    savePref('on'); keyboardSeen = false; update();
  });
  rotate.addEventListener('click', function () { document.documentElement.classList.add('pt-rotate-ok'); });

  // ---- When to show -----------------------------------------------------
  var stage = document.getElementById('stage');
  function playing() { return !!stage && stage.style.display !== 'none' && stage.style.display !== ''; }
  function wanted() {
    if (pref === 'off') return false;
    if (pref === 'on') return true;
    return touchy && !keyboardSeen;
  }
  function update() {
    var p = playing();
    document.documentElement.classList.toggle('pt-playing', p && touchy);
    var show = p && wanted();
    if (!show && root.classList.contains('show')) releaseAll();
    root.classList.toggle('show', show);
    if (show) sticks.forEach(function (s) { s.rest(); });
    showBtn.style.display = p && !show && (touchy || pref !== 'auto') ? 'block' : 'none';
  }

  // Real keyboard in use (an iPad with a keyboard, say): get out of the way.
  window.addEventListener('keydown', function (ev) {
    if (ev.psychoTouch || !ev.isTrusted || keyboardSeen || pref !== 'auto') return;
    keyboardSeen = true; update();
  }, true);
  window.addEventListener('touchstart', function () {
    if (keyboardSeen && pref === 'auto') { keyboardSeen = false; update(); }
  }, { passive: true, capture: true });

  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', function () { if (document.hidden) releaseAll(); });
  window.addEventListener('resize', function () { if (root.classList.contains('show')) sticks.forEach(function (s) { s.rest(); }); });

  // On a phone, Play also goes fullscreen and locks landscape where the
  // browser allows it (Android Chrome; iPhone Safari has neither).
  var playBtn = document.getElementById('play');
  if (playBtn && touchy) playBtn.addEventListener('click', function () {
    var el = stage || document.documentElement;
    var req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req || document.fullscreenElement || document.webkitFullscreenElement) return;
    try {
      var p = req.call(el, { navigationUI: 'hide' });
      if (p && p.then) p.then(function () {
        if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(function () {});
      }, function () {});
    } catch (e) {}
  });

  function mount() {
    // Inside the stage, so the controls stay visible when it goes fullscreen.
    var host = stage || document.body;
    host.appendChild(root); host.appendChild(showBtn); host.appendChild(rotate);
    if (stage) new MutationObserver(update).observe(stage, { attributes: true, attributeFilter: ['style'] });
    update();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

  window.psychoTouch = { press: press, release: release, tap: tap, update: update };
})();
