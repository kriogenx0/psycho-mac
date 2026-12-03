// Psycho: 3D view.
//
// Linked with --post-js, so it shares scope with the Emscripten runtime
// (HEAPU8, HEAPF32, HEAP32, HEAPU16, UTF8ToString, the _psycho3d_* exports).
//
// The engine still runs the whole game and draws its normal 2D frame. While
// the 3D view is on, web3d.cpp records, for every frame, each 3D model the
// scene drew (the game's own people, weapons and items: points, triangles and
// colours straight from wasm memory, plus a transform and a realm position)
// and calls Module.psycho3DFrame(). This file draws that moment with three.js
// into #canvas3d, laid over the part of the screen where the level is shown:
//
//  - the level: a terrain built from the attribute map's height grid, with
//    walls where heights change, painted with the level art (the AI-upscaled
//    art when the private pack has it). Each vertex takes the art pixel the
//    original camera saw at that point, so faces the 1997 view could see look
//    right, and the others are approximations until later phases;
//  - people and objects as real 3D meshes, lit by a sun with soft shadows;
//  - bodies the engine painted into the background, kept as models.
//
// Cameras: 'classic' looks north like the original, tilted at the level's
// own view angle; 'chase' follows behind the player. With mouse aiming, the
// cursor is cast into the 3D scene and the realm point it hits becomes the
// aim point (psycho3d_set_aim -> input.cpp).
//
// Page settings: Module.psycho3DView ('2d' | '3d'), Module.psycho3DCam
// ('classic' | 'chase'). Module.psycho3DApply() applies them.
(function () {
  var THREE = null, loading = false, failed = false;
  var renderer = null, scene = null, camera = null, sun = null, hemi = null, canvas = null;
  var terrain = null, levelSerial = -1, levelHood = 0;
  var geoCache = new Map(), meshPool = [], deadMeshes = [], deadSerial = -1;
  var refPal = null, refSum = 0, palGen = 0;
  var hdManifest = null;
  var level = null;        // { rotX, sin, cos, scaleH, scale3d, name, grid... }
  var camState = null;     // smoothed camera
  var camYaw = null, camYawTime = 0;
  var mouse = { x: 0, y: 0, inside: false, t: 0 };
  var lastFrame = null;
  var enabled = false;

  Module.psycho3DView = Module.psycho3DView || '2d';
  Module.psycho3DCam = Module.psycho3DCam || 'classic';

  fetch('data/hd/manifest.json', { cache: 'no-cache' }).then(function (r) {
    return r.ok ? r.json() : null;
  }).then(function (m) { if (m && m.levels) hdManifest = m; }, function () {});

  function want3D() { return Module.psycho3DView === '3d' && !failed; }

  Module.psycho3DApply = function () {
    var on = want3D();
    if (on && !THREE) { load(); return; }
    setEnabled(on);
  };

  function setEnabled(on) {
    enabled = on;
    try { _psycho3d_enable(on ? 1 : 0); } catch (e) {}
    if (!on) {
      try { _psycho3d_set_aim(0, 0, 0, 0); } catch (e) {}
      if (canvas) canvas.style.visibility = 'hidden';
    }
  }

  function load() {
    if (loading) return;
    loading = true;
    import('./three.module.min.js').then(function (mod) {
      THREE = mod;
      init();
      setEnabled(want3D());
    }, function (e) {
      console.warn('psycho 3d: could not load three.js', e);
      failed = true;
      Module.psycho3DFailed = true;
      window.dispatchEvent(new Event('psycho-3d-failed'));
    });
  }

  function init() {
    canvas = document.getElementById('canvas3d');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'canvas3d';
      document.getElementById('stage').appendChild(canvas);
    }
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' });
    } catch (e) {
      console.warn('psycho 3d: no WebGL', e);
      failed = true;
      return;
    }
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 1);

    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x000000, 900, 2200);
    camera = new THREE.PerspectiveCamera(40, 4 / 3, 10, 5000);

    hemi = new THREE.HemisphereLight(0xdde6ff, 0x6a5a48, 1.15);
    scene.add(hemi);
    sun = new THREE.DirectionalLight(0xfff1dc, 1.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    var sc = sun.shadow.camera;
    sc.left = -520; sc.right = 520; sc.top = 520; sc.bottom = -520; sc.near = 10; sc.far = 2400;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 1.5;
    sun.shadow.radius = 3;
    scene.add(sun);
    scene.add(sun.target);
    initEffects();

    // The game canvas gets every mouse event (the 3D canvas ignores them);
    // remember where the cursor is to aim through the 3D view.
    var gc = document.getElementById('canvas');
    function onMove(ev) { if (document.pointerLockElement) return; mouse.x = ev.clientX; mouse.y = ev.clientY; mouse.inside = true; mouse.t = performance.now(); }
    gc.addEventListener('mousemove', onMove, true);
    gc.addEventListener('mousedown', onMove, true);
    gc.addEventListener('mouseleave', function () { mouse.inside = false; }, true);
  }

  // ---- Palette ----------------------------------------------------------
  // The engine's palette is B,G,R,A bytes. Models are coloured with the
  // brightest palette seen this level (levels fade in from black); the
  // current palette's brightness relative to it dims the whole view, so
  // fades and flashes still show.
  function notePalette(ptr) {
    var p = HEAPU8.subarray(ptr, ptr + 1024), sum = 0;
    for (var i = 0; i < 256; i++) sum += p[i * 4] + p[i * 4 + 1] + p[i * 4 + 2];
    if (!refPal || sum > refSum * 1.02) {
      refPal = new Uint8Array(p);
      refSum = sum;
      palGen++;
      geoCache.forEach(function (g) { g.dispose(); });
      geoCache.clear();
      if (terrain && terrain.fromEngine) rebuildEngineTexture();
    }
    return refSum > 0 ? Math.min(1, sum / refSum) : 1;
  }
  function palColor(i, out) {
    var c = new THREE.Color();
    c.setRGB(refPal[i * 4 + 2] / 255, refPal[i * 4 + 1] / 255, refPal[i * 4] / 255, THREE.SRGBColorSpace);
    out[0] = c.r; out[1] = c.g; out[2] = c.b;
  }

  // ---- Models -----------------------------------------------------------
  function geometryFor(pts, numPts, tris, numTris, colors) {
    var key = pts + ':' + tris + ':' + colors;
    var g = geoCache.get(key);
    if (g) return g;
    var pos = new Float32Array(numTris * 9), col = new Float32Array(numTris * 9);
    var f = HEAPF32, u16 = HEAPU16, u8 = HEAPU8, rgb = [0.6, 0.6, 0.6];
    var pBase = pts >> 2, tBase = tris >> 1;
    for (var t = 0; t < numTris; t++) {
      if (colors) palColor(u8[colors + t], rgb);
      for (var k = 0; k < 3; k++) {
        var vi = u16[tBase + t * 3 + k];
        if (vi >= numPts) vi = 0;
        var o = t * 9 + k * 3;
        pos[o] = f[pBase + vi * 4]; pos[o + 1] = f[pBase + vi * 4 + 1]; pos[o + 2] = f[pBase + vi * 4 + 2];
        col[o] = rgb[0]; col[o + 1] = rgb[1]; col[o + 2] = rgb[2];
      }
    }
    g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    if (geoCache.size > 6000) { geoCache.forEach(function (x) { x.dispose(); }); geoCache.clear(); }
    geoCache.set(key, g);
    return g;
  }

  var modelMaterial = null;
  function newModelMesh() {
    if (!modelMaterial) modelMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    var m = new THREE.Mesh(undefined, modelMaterial);
    m.matrixAutoUpdate = false;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = true;
    scene.add(m);
    return m;
  }

  // Item layout (web3d.cpp Web3DItem), in 4-byte words.
  function readItem(base, i, size) {
    var w = (base + i * size) >> 2, f = HEAPF32, n = HEAP32;
    return {
      m: [f[w], f[w + 1], f[w + 2], f[w + 3], f[w + 4], f[w + 5], f[w + 6], f[w + 7], f[w + 8], f[w + 9], f[w + 10], f[w + 11]],
      x: f[w + 12], y: f[w + 13], z: f[w + 14],
      pts: n[w + 15] >>> 0, numPts: n[w + 16], tris: n[w + 17] >>> 0, numTris: n[w + 18], colors: n[w + 19] >>> 0,
      bright: n[w + 20], thing: n[w + 21], flags: n[w + 22], classId: n[w + 23], rot: f[w + 24]
    };
  }
  function place(mesh, it) {
    mesh.geometry = geometryFor(it.pts, it.numPts, it.tris, it.numTris, it.colors);
    var m = it.m;
    mesh.matrix.set(m[0], m[1], m[2], m[3] + it.x,
                    m[4], m[5], m[6], m[7] + it.y,
                    m[8], m[9], m[10], m[11] + it.z,
                    0, 0, 0, 1);
    mesh.matrixWorldNeedsUpdate = true;
    mesh.visible = true;
  }

  // ---- Level ------------------------------------------------------------
  function readLevel() {
    var ptr = _psycho3d_level(4);
    if (!ptr) return null;
    var w = ptr >> 2, n = HEAP32, f = HEAPF32;
    var L = {
      bg: n[w] >>> 0, bgW: n[w + 1], bgH: n[w + 2], bgPitch: n[w + 3],
      rotX: n[w + 4], scaleH: n[w + 5] !== 0, scale3d: f[w + 6],
      grid: n[w + 7] >>> 0, gw: n[w + 8], gh: n[w + 9], step: n[w + 10],
      name: n[w + 11] ? UTF8ToString(n[w + 11] >>> 0) : ''
    };
    L.cells = new Uint16Array(HEAPU16.buffer, L.grid, L.gw * L.gh).slice();
    L.hood = L.name.replace(/^.*[\/\\:]/, '').replace(/\..*$/, '');
    var a = L.rotX * Math.PI / 180;
    L.sin = Math.sin(a); L.cos = Math.cos(a);
    if (L.sin < 0.05) L.sin = 0.05;
    return L;
  }

  function heightOf(L, cell) {
    var h2 = 4 * (cell & 255);
    return L.scaleH ? h2 / Math.max(L.cos, 0.05) : h2;
  }

  // Build the terrain mesh: one quad per run of equal-height cells in a row,
  // plus vertical walls where neighbouring heights differ.
  function buildTerrainGeometry(L) {
    var pos = [], uv = [], nrm = [], idx = [];
    var W = L.bgW || L.gw * L.step, H = L.bgH || L.gh * L.step;
    var st = L.step, s = L.sin, c = L.cos;
    function vert(x, y, z, nx, ny, nz) {
      pos.push(x, y, z); nrm.push(nx, ny, nz);
      // The art pixel the original camera saw at this realm point.
      uv.push(x / W, (z * s - c * y) / H);
      return pos.length / 3 - 1;
    }
    function quad(a, b, cc, d, nx, ny, nz) {
      var i0 = vert(a[0], a[1], a[2], nx, ny, nz), i1 = vert(b[0], b[1], b[2], nx, ny, nz);
      var i2 = vert(cc[0], cc[1], cc[2], nx, ny, nz), i3 = vert(d[0], d[1], d[2], nx, ny, nz);
      idx.push(i0, i1, i2, i0, i2, i3);
    }
    var gw = L.gw, gh = L.gh, cells = L.cells;
    function hAt(i, j) { return heightOf(L, cells[j * gw + i]); }
    var zOf = function (row) { return row * st / s; };
    for (var j = 0; j < gh; j++) {
      var z0 = zOf(j), z1 = zOf(j + 1);
      // Tops.
      var i = 0;
      while (i < gw) {
        var h = hAt(i, j), i1 = i + 1;
        while (i1 < gw && hAt(i1, j) === h) i1++;
        var x0 = i * st, x1 = i1 * st;
        quad([x0, h, z0], [x0, h, z1], [x1, h, z1], [x1, h, z0], 0, 1, 0);
        i = i1;
      }
      // Walls between this row and the next (facing +z or -z).
      if (j + 1 < gh) {
        i = 0;
        while (i < gw) {
          var ha = hAt(i, j), hb = hAt(i, j + 1);
          if (ha === hb) { i++; continue; }
          var k = i + 1;
          while (k < gw && hAt(k, j) === ha && hAt(k, j + 1) === hb) k++;
          var lo = Math.min(ha, hb), hi = Math.max(ha, hb), xa = i * st, xb = k * st;
          var nz = ha > hb ? 1 : -1;
          quad([xa, lo, z1], [xb, lo, z1], [xb, hi, z1], [xa, hi, z1], 0, 0, nz);
          i = k;
        }
      }
      // Walls between columns (facing +x or -x).
      for (i = 0; i + 1 < gw; i++) {
        var hl = hAt(i, j), hr = hAt(i + 1, j);
        if (hl === hr) continue;
        var xw = (i + 1) * st, lo2 = Math.min(hl, hr), hi2 = Math.max(hl, hr);
        quad([xw, lo2, z0], [xw, lo2, z1], [xw, hi2, z1], [xw, hi2, z0], hl > hr ? 1 : -1, 0, 0);
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    return g;
  }

  function engineTexture(L) {
    if (!L.bg || !refPal) return null;
    var data = new Uint8Array(L.bgW * L.bgH * 4), src = HEAPU8;
    for (var y = 0; y < L.bgH; y++) {
      var row = L.bg + y * L.bgPitch, o = y * L.bgW * 4;
      for (var x = 0; x < L.bgW; x++, o += 4) {
        var i = src[row + x] * 4;
        data[o] = refPal[i + 2]; data[o + 1] = refPal[i + 1]; data[o + 2] = refPal[i]; data[o + 3] = 255;
      }
    }
    var t = new THREE.DataTexture(data, L.bgW, L.bgH, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    t.needsUpdate = true;
    return t;
  }
  function rebuildEngineTexture() {
    if (!terrain || !level) return;
    var t = engineTexture(level);
    if (!t) return;
    if (terrain.material.map) terrain.material.map.dispose();
    terrain.material.map = t;
    terrain.material.needsUpdate = true;
  }

  function buildLevel() {
    var L = readLevel();
    if (!L || !L.gw) return false;
    level = L;
    if (terrain) {
      scene.remove(terrain);
      terrain.geometry.dispose();
      if (terrain.material.map) terrain.material.map.dispose();
      terrain.material.dispose();
      terrain = null;
    }
    var mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    terrain = new THREE.Mesh(buildTerrainGeometry(L), mat);
    terrain.receiveShadow = true;
    terrain.castShadow = true;
    scene.add(terrain);
    terrain.fromEngine = true;
    var useHD = Module.psychoArt !== 'original' && hdManifest && hdManifest.levels && hdManifest.levels[L.hood];
    if (useHD) {
      var url = 'data/hd/' + L.hood + '.webp' + (hdManifest.version ? '?v=' + hdManifest.version : '');
      var mine = terrain;
      new THREE.TextureLoader().load(url, function (t) {
        if (terrain !== mine) { t.dispose(); return; }
        t.colorSpace = THREE.SRGBColorSpace;
        t.flipY = false;
        t.anisotropy = renderer.capabilities.getMaxAnisotropy();
        t.needsUpdate = true;
        if (mat.map) mat.map.dispose();
        mat.map = t;
        mat.needsUpdate = true;
        terrain.fromEngine = false;
      });
    }
    rebuildEngineTexture();
    // Reset per-level caches.
    geoCache.forEach(function (g) { g.dispose(); });
    geoCache.clear();
    camState = null;
    camYaw = null;
    clearSprites();
    return true;
  }

  // ---- Effects ----------------------------------------------------------
  // 2D effect sprites (fire, explosions, smoke, sparks, blood spray) become
  // billboards at their thing's realm position, drawn with the same pixels.
  // Explosions, fire, rockets and gunshots light the scene around them.
  var spriteTex = new Map(), spritePool = [], lights = [], tracer = null, shots = [];
  var MAX_LIGHTS = 8;

  function initEffects() {
    for (var i = 0; i < MAX_LIGHTS; i++) {
      var l = new THREE.PointLight(0xffa040, 0, 360, 1.25);
      l.castShadow = false;
      scene.add(l);
      lights.push(l);
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(512 * 6), 3));
    g.setDrawRange(0, 0);
    tracer = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xfff0a0, transparent: true, opacity: 0.85 }));
    tracer.frustumCulled = false;
    scene.add(tracer);
  }

  function clearSprites() {
    spriteTex.forEach(function (m) { m.map.dispose(); m.dispose(); });
    spriteTex.clear();
    shots = [];
  }

  function spriteMaterial(ptr, w, h, mask) {
    var key = ptr + ':' + w + 'x' + h + ':' + mask + ':' + palGen;
    var m = spriteTex.get(key);
    if (m) return m;
    var src = HEAPU8, data = new Uint8Array(w * h * 4);
    for (var i = 0, n = w * h; i < n; i++) {
      var c = src[ptr + i];
      if (!c) continue;
      data[i * 4] = refPal[c * 4 + 2]; data[i * 4 + 1] = refPal[c * 4 + 1]; data[i * 4 + 2] = refPal[c * 4]; data[i * 4 + 3] = mask ? src[mask + i] : 255;
    }
    var t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = true;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    m = new THREE.SpriteMaterial({ map: t, transparent: true, alphaTest: 0.02, depthWrite: false, fog: true });
    if (spriteTex.size > 3000) clearSprites();
    spriteTex.set(key, m);
    return m;
  }

  function updateEffects(fr, target) {
    var glow = {};
    for (var g = 0; g < fr.numGlow; g++) glow[HEAP32[(fr.glow >> 2) + g]] = g;
    var sources = [], used = 0;
    for (var i = 0; i < fr.numSprites; i++) {
      var w = (fr.sprites + i * fr.spriteSize) >> 2, f = HEAPF32, n = HEAP32;
      var ptr = n[w] >>> 0, sw = n[w + 1], sh = n[w + 2];
      var x = f[w + 3], y = f[w + 4], z = f[w + 5], ox = n[w + 6], oy = n[w + 7], alpha = n[w + 8], cls = n[w + 9], mask = n[w + 11] >>> 0;
      if (!ptr || sw <= 0 || sh <= 0) continue;
      if (used >= spritePool.length) { var sp = new THREE.Sprite(); sp.renderOrder = 2; scene.add(sp); spritePool.push(sp); }
      var s2 = spritePool[used++];
      var mat = spriteMaterial(ptr, sw, sh, mask);
      s2.material = mat;
      mat.opacity = Math.max(0.15, Math.min(1, alpha / 255));
      s2.position.set(x, y, z);
      // The thing's 2D spot sits at (-ox, -oy) in the image.
      s2.center.set(-ox / sw, 1 + oy / sh);
      // 2D pixels above the spot stand for height (1 / cos of the view angle).
      s2.scale.set(sw, sh / Math.max(level.cos, 0.3), 1);
      s2.visible = true;
      if (cls in glow) {
        var gi = glow[cls];
        // Centre of the flame or blast, a little above the ground.
        var cy = y + Math.max(12, (-oy - sh / 2) / Math.max(level.cos, 0.3));
        sources.push({ x: x, y: cy, z: z, kind: gi === 0 ? 'blast' : (gi >= 7 ? 'rocket' : 'fire') });
      }
    }
    for (var u = used; u < spritePool.length; u++) spritePool[u].visible = false;

    // Gunshots: a short tracer and a muzzle flash.
    var now = performance.now();
    for (var k = 0; k < fr.numShots; k++) {
      var b = (fr.shots >> 2) + k * 6, F = HEAPF32;
      shots.push({ t: now, a: [F[b], F[b + 1], F[b + 2]], b: [F[b + 3], F[b + 4], F[b + 5]] });
    }
    shots = shots.filter(function (s) { return now - s.t < 90; });
    if (shots.length > 512) shots = shots.slice(-512);
    var pos = tracer.geometry.attributes.position;
    shots.forEach(function (s, j) {
      pos.setXYZ(j * 2, s.a[0], s.a[1], s.a[2]);
      pos.setXYZ(j * 2 + 1, s.b[0], s.b[1], s.b[2]);
      if (j < 4) sources.push({ x: s.a[0], y: s.a[1], z: s.a[2], kind: 'muzzle' });
    });
    pos.needsUpdate = true;
    tracer.geometry.setDrawRange(0, shots.length * 2);

    // Light the strongest sources nearest the camera's target.
    var RANK = { blast: 0, muzzle: 1, rocket: 2, fire: 3 };
    sources.forEach(function (s) {
      var dx = s.x - target.x, dz = s.z - target.z;
      s.score = RANK[s.kind] * 1e6 + dx * dx + dz * dz;
    });
    sources.sort(function (a, b) { return a.score - b.score; });
    // Many fire sprites burn side by side: one light per neighbourhood.
    var picked = [];
    for (var q = 0; q < sources.length && picked.length < MAX_LIGHTS; q++) {
      var s3 = sources[q], near = false;
      for (var r = 0; r < picked.length; r++) {
        var p = picked[r], ddx = p.x - s3.x, ddz = p.z - s3.z;
        if (ddx * ddx + ddz * ddz < 60 * 60) { near = true; break; }
      }
      if (!near) picked.push(s3);
    }
    var flick = 0.85 + 0.3 * Math.random();
    lights.forEach(function (l, li) {
      var s4 = picked[li];
      if (!s4) { l.intensity = 0; return; }
      l.position.set(s4.x, s4.y + 6, s4.z);
      if (s4.kind === 'blast') { l.color.setHex(0xffc070); l.intensity = 2600; l.distance = 520; }
      else if (s4.kind === 'muzzle') { l.color.setHex(0xffd890); l.intensity = 900 * flick; l.distance = 300; }
      else if (s4.kind === 'rocket') { l.color.setHex(0xff9a40); l.intensity = 700 * flick; l.distance = 280; }
      else { l.color.setHex(0xff8030); l.intensity = 800 * flick; l.distance = 340; }
    });
  }

  // ---- Camera -----------------------------------------------------------
  function updateCamera(fr, dude) {
    var L = level, v = fr.view;
    // Look at the player, or the middle of the engine's own view.
    var tx, ty, tz, rot = 0;
    if (dude) { tx = dude.x; ty = dude.y; tz = dude.z; rot = dude.rot; }
    else {
      tx = v[0] + v[2] / 2;
      ty = 0;
      tz = (v[1] + v[3] / 2) / L.sin;
    }
    var desired;
    if (Module.psycho3DCam === 'chase' && dude) {
      // The camera keeps its own heading. With the mouse in use it turns
      // only while the cursor is held towards an edge, so aiming at the
      // cursor never drags the camera (and the aim) round in a loop. With
      // the keyboard it swings in behind the player.
      var now = performance.now(), dt = Math.min(0.1, (now - (camYawTime || now)) / 1000);
      camYawTime = now;
      if (camYaw === null) camYaw = rot;
      var R = canvas._rect, mouseAiming = mouse.inside && now - mouse.t < 2500 && R;
      if (mouseAiming) {
        var nx = (mouse.x - R.left) / R.w * 2 - 1, dz = 0.45;
        if (Math.abs(nx) > dz) camYaw -= Math.sign(nx) * (Math.abs(nx) - dz) / (1 - dz) * 150 * dt;
      } else {
        var diff = ((rot - camYaw) % 360 + 540) % 360 - 180;
        camYaw += diff * Math.min(1, dt * 4);
      }
      var a = camYaw * Math.PI / 180, fx = Math.cos(a), fz = -Math.sin(a);
      desired = { px: tx - fx * 250, py: ty + 175, pz: tz - fz * 250, lx: tx + fx * 110, ly: ty + 25, lz: tz + fz * 110 };
    } else {
      camYaw = null;
      // The original looks north, tilted down at the level's view angle.
      var e = Math.max(25, Math.min(75, L.rotX || 45)) * Math.PI / 180, d = 640;
      desired = { px: tx, py: ty + Math.sin(e) * d, pz: tz + Math.cos(e) * d, lx: tx, ly: ty, lz: tz };
    }
    if (!camState) camState = desired;
    else {
      var k = Module.psycho3DCam === 'chase' ? 0.18 : 0.35;
      for (var key in desired) camState[key] += (desired[key] - camState[key]) * k;
    }
    camera.position.set(camState.px, camState.py, camState.pz);
    camera.lookAt(camState.lx, camState.ly, camState.lz);
    camera.updateMatrixWorld();

    // Keep the sun's shadow box around what the camera looks at.
    sun.target.position.set(camState.lx, 0, camState.lz);
    sun.position.set(camState.lx - 420, 900, camState.lz + 260);
    sun.target.updateMatrixWorld();
    return { x: tx, y: ty, z: tz };
  }

  // ---- Layout -----------------------------------------------------------
  function layoutCanvas(fr, gameW, gameH) {
    var gc = document.getElementById('canvas');
    var r = gc.getBoundingClientRect(), stage = document.getElementById('stage').getBoundingClientRect();
    if (!r.width || !gameW) return false;
    var sx = r.width / gameW, sy = r.height / gameH, v = fr.view;
    var left = r.left - stage.left + v[4] * sx, top = r.top - stage.top + v[5] * sy;
    var w = Math.round(v[2] * sx), h = Math.round(v[3] * sy);
    if (w < 8 || h < 8) return false;
    var st = canvas.style;
    st.position = 'absolute';
    st.left = Math.round(left) + 'px'; st.top = Math.round(top) + 'px';
    st.width = w + 'px'; st.height = h + 'px';
    st.transform = 'none';
    st.pointerEvents = 'none';
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    // Keep the drawing buffer reasonable on very large screens.
    var maxPx = 3840 * 2160, px = w * h * dpr * dpr;
    if (px > maxPx) dpr *= Math.sqrt(maxPx / px);
    var bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) renderer.setSize(bw, bh, false);
    if (camera.aspect !== w / h) { camera.aspect = w / h; camera.updateProjectionMatrix(); }
    canvas._rect = { left: r.left + v[4] * sx, top: r.top + v[5] * sy, w: w, h: h };
    return true;
  }

  // ---- Aim --------------------------------------------------------------
  var ray = null, plane = null, hit = null;
  function updateAim(target) {
    var R = canvas._rect;
    if (!mouse.inside || !R) { _psycho3d_set_aim(0, 0, 0, 0); return; }
    var nx = (mouse.x - R.left) / R.w * 2 - 1, ny = -((mouse.y - R.top) / R.h * 2 - 1);
    if (nx < -1 || nx > 1 || ny < -1 || ny > 1) { _psycho3d_set_aim(0, 0, 0, 0); return; }
    if (!ray) { ray = new THREE.Raycaster(); plane = new THREE.Plane(); hit = new THREE.Vector3(); }
    ray.setFromCamera({ x: nx, y: ny }, camera);
    plane.set(new THREE.Vector3(0, 1, 0), -target.y);
    if (ray.ray.intersectPlane(plane, hit)) _psycho3d_set_aim(1, hit.x, hit.y, hit.z);
    else _psycho3d_set_aim(0, 0, 0, 0);
  }

  // ---- Frame ------------------------------------------------------------
  // web3d.cpp hands over a table of 32-bit values, in this order.
  var FRAME_FIELDS = ['fresh', 'items', 'numItems', 'dead', 'numDead', 'deadSerial', 'levelSerial', 'view', 'palette',
    'itemSize', 'dudeClass', 'frameW', 'frameH', 'hood', 'sprites', 'numSprites', 'spriteSize',
    'shots', 'numShots', 'glow', 'numGlow'];
  Module.psycho3DFrameRaw = function (ptr) {
    var fr = {}, b = ptr >> 2;
    for (var i = 0; i < FRAME_FIELDS.length; i++) fr[FRAME_FIELDS[i]] = HEAP32[b + i];
    Module.psycho3DFrame(fr);
  };
  Module.psycho3DFrame = function (fr) {
    if (!enabled || !renderer) return;
    var gameW = fr.frameW, gameH = fr.frameH;
    if (!fr.fresh) { canvas.style.visibility = 'hidden'; _psycho3d_set_aim(0, 0, 0, 0); return; }
    var fade = notePalette(fr.palette);
    fr.view = Array.prototype.slice.call(HEAP32.subarray(fr.view >> 2, (fr.view >> 2) + 6));

    if (fr.levelSerial !== levelSerial || fr.hood !== levelHood || !level) {
      var t0 = performance.now();
      if (!buildLevel()) return;
      console.log('psycho 3d: built ' + level.hood + ' (' + level.gw + 'x' + level.gh + ' cells) in ' + Math.round(performance.now() - t0) + ' ms');
      levelSerial = fr.levelSerial;
      levelHood = fr.hood;
      deadSerial = -1;
    }
    if (!layoutCanvas(fr, gameW, gameH)) return;

    // Living models.
    var dude = null, used = 0;
    for (var i = 0; i < fr.numItems; i++) {
      var it = readItem(fr.items, i, fr.itemSize);
      if (!it.numTris || !it.pts) continue;
      if (it.classId === fr.dudeClass && !(it.flags & 4) && !dude) dude = it;
      if (used >= meshPool.length) meshPool.push(newModelMesh());
      place(meshPool[used++], it);
    }
    for (var u = used; u < meshPool.length; u++) meshPool[u].visible = false;

    // Bodies painted into the background.
    if (fr.deadSerial !== deadSerial) {
      deadSerial = fr.deadSerial;
      deadMeshes.forEach(function (m) { m.visible = false; });
      for (var d = 0; d < fr.numDead; d++) {
        var di = readItem(fr.dead, d, fr.itemSize);
        if (!di.numTris || !di.pts) continue;
        if (d >= deadMeshes.length) deadMeshes.push(newModelMesh());
        place(deadMeshes[d], di);
      }
    }

    var target = updateCamera(fr, dude);
    updateEffects(fr, target);
    updateAim(target);
    canvas.style.filter = fade < 0.99 ? 'brightness(' + fade.toFixed(3) + ')' : '';
    canvas.style.visibility = 'visible';
    renderer.render(scene, camera);
  };

})();
