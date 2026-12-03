// Psycho: AI-enhanced level art.
//
// Linked with --post-js, so it shares scope with the Emscripten runtime
// (HEAPU8, UTF8ToString).
//
// The engine still draws every frame at its own resolution (480 lines). Each
// frame, rspPresentFrame() calls Module.psychoHDFrame() with the paletted
// frame, the palette and, when a level is on screen, which part of which
// level background the camera shows (CCamera::Snap). This compositor draws
// the frame into #hdcanvas, a WebGL2 canvas laid over the game canvas, and
// wherever a screen pixel still shows the untouched level background (its
// palette index matches the original background there, and so do its
// neighbours) it shows the AI-upscaled background instead. Characters,
// effects, blood painted into the level, the HUD and menus keep the original
// pixels, scaled the same way as the normal Sharp / Pixelated / Smooth modes.
//
// The upscaled art comes from the private data pack, never from the repo:
//   data/hd/manifest.json   { "levels": { "<hood>": { "w", "h", "scale", "pal": [768 bytes] } }, "version" }
//   data/hd/<hood>.webp     the level background, upscaled (scale x w by scale x h)
//   data/hd/<hood>.idx.gz   the original background's palette indices, w*h bytes, gzipped
//
// It also redraws text at display resolution. The engine (WebText.cpp)
// reports, just before each psychoHDFrame call, which font glyphs are visible
// in the frame (Module.psychoTextFrame) and, once per glyph, the largest
// master bitmap of it in its font (Module.psychoTextGlyph). The compositor
// fills the original glyph pixels in from their surroundings, then draws each
// glyph from a smoothed, upscaled version of its master in the glyph's
// palette colour, so it follows palette fades too. Nothing is downloaded for
// this: the fonts come from the game's own data in the page.
//
// It also draws the 3D characters (player, enemies, bystanders) sharper.
// The engine renders each one a second time at K times the resolution
// (scene.cpp, webchars.cpp) and, just before psychoHDFrame, hands over that
// HD layer (Module.psychoCharFrame) together with a frame in which the
// characters' pixels hold what was under them. Pixels that something else
// drew over afterwards (a building in front, blood, an explosion, the HUD)
// are already left out of the HD layer. The compositor draws the level from
// that frame, so the AI art continues under the characters, then the HD
// characters over it with smooth edges.
//
// Page settings it reads: Module.psychoArt ('ai' | 'original'),
// Module.psychoText ('hd' | 'original'), Module.psychoChars ('hd' |
// 'original', read by the engine) and Module.psychoScaling
// ('sharp' | 'pixel' | 'smooth').
(function () {
  var canvas = null, gl = null, prog = null, uni = {}, tex = {}, failed = false;
  var manifest = null, levels = {}, current = null;
  var frameW = 0, frameH = 0;
  // HD character layer: texture unit 7, (K*W) x (K*H) palette indices.
  var chars = { on: false, k: 1, w: 0, h: 0, prev: null };

  Module.psychoHDAvailable = false;
  fetch('data/hd/manifest.json', { cache: 'no-cache' }).then(function (r) {
    return r.ok ? r.json() : null;
  }).then(function (m) {
    if (!m || !m.levels) return;
    manifest = m;
    Module.psychoHDAvailable = true;
    window.dispatchEvent(new Event('psycho-hd-available'));
  }, function () {});

  var VS = '#version 300 es\n' +
    'in vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }';
  var FS = '#version 300 es\n' +
    'precision highp float; precision highp int; precision highp usampler2D;\n' +
    'uniform usampler2D uFrame; uniform sampler2D uPal;\n' +
    'uniform usampler2D uBgIdx; uniform sampler2D uBgPal; uniform sampler2D uHD;\n' +
    'uniform vec2 uGame; uniform vec2 uOut; uniform vec4 uView; uniform vec2 uMap; uniform vec2 uBgSize;\n' +
    'uniform int uHDOn; uniform int uMode; uniform int uTextOn; uniform usampler2D uTextMask;\n' +
    'uniform int uCharOn; uniform float uCharK; uniform usampler2D uChar;\n' +
    'out vec4 outColor;\n' +
    // The engine's palette is stored as B,G,R,A bytes.
    'vec3 pal(uint i) { return texelFetch(uPal, ivec2(int(i), 0), 0).bgr; }\n' +
    'uint idxAt(ivec2 q) { q = clamp(q, ivec2(0), ivec2(uGame) - 1); return texelFetch(uFrame, q, 0).r; }\n' +
    'bool isText(ivec2 q) { q = clamp(q, ivec2(0), ivec2(uGame) - 1); return uTextOn == 1 && texelFetch(uTextMask, q, 0).r != 0u; }\n' +
    // Under a redrawn glyph: blend the nearest pixels that are not text.
    'vec3 fillAt(ivec2 q) {\n' +
    '  vec3 sum = vec3(0.0); float wsum = 0.0;\n' +
    '  for (int dy = -3; dy <= 3; dy++) for (int dx = -3; dx <= 3; dx++) {\n' +
    '    ivec2 r = q + ivec2(dx, dy);\n' +
    '    if (isText(r)) continue;\n' +
    '    float w = 1.0 / float(dx * dx + dy * dy);\n' +
    '    sum += pal(idxAt(r)) * w; wsum += w;\n' +
    '  }\n' +
    '  return wsum > 0.0 ? sum / wsum : pal(idxAt(q));\n' +
    '}\n' +
    'vec3 colAt(ivec2 q) { return isText(q) ? fillAt(q) : pal(idxAt(q)); }\n' +
    'vec3 lowColor(vec2 p) {\n' +
    '  if (uMode == 1) return colAt(ivec2(floor(p)));\n' +
    '  vec2 t = p - 0.5; vec2 i = floor(t); vec2 f = t - i;\n' +
    // Sharp: bilinear only across the last fraction of an output pixel at
    // each texel edge, so pixels stay square without uneven widths.
    '  if (uMode == 0) { float s = uOut.y / uGame.y; f = clamp((f - 0.5) * s + 0.5, 0.0, 1.0); }\n' +
    '  ivec2 b = ivec2(i);\n' +
    '  vec3 a = mix(colAt(b), colAt(b + ivec2(1, 0)), f.x);\n' +
    '  vec3 c = mix(colAt(b + ivec2(0, 1)), colAt(b + ivec2(1, 1)), f.x);\n' +
    '  return mix(a, c, f.y);\n' +
    '}\n' +
    // HD characters, premultiplied: index 0 is empty.
    'vec4 charAt(ivec2 q) { q = clamp(q, ivec2(0), ivec2(uGame * uCharK) - 1); uint c = texelFetch(uChar, q, 0).r;\n' +
    '  return c == 0u ? vec4(0.0) : vec4(pal(c), 1.0); }\n' +
    'vec4 charColor(vec2 p) {\n' +
    '  vec2 h = p * uCharK;\n' +
    '  if (uMode == 1) return charAt(ivec2(floor(h)));\n' +
    '  vec2 t = h - 0.5; vec2 i = floor(t); vec2 f = t - i;\n' +
    '  float s = uOut.y / (uGame.y * uCharK);\n' +
    '  if (uMode == 0 && s > 1.0) f = clamp((f - 0.5) * s + 0.5, 0.0, 1.0);\n' +
    '  ivec2 b = ivec2(i);\n' +
    '  vec4 a = mix(charAt(b), charAt(b + ivec2(1, 0)), f.x);\n' +
    '  vec4 c = mix(charAt(b + ivec2(0, 1)), charAt(b + ivec2(1, 1)), f.x);\n' +
    '  return mix(a, c, f.y);\n' +
    '}\n' +
    'void main() {\n' +
    '  vec2 p = vec2(gl_FragCoord.x, uOut.y - gl_FragCoord.y) / uOut * uGame;\n' +
    '  vec3 low = lowColor(p);\n' +
    '  vec3 col = low;\n' +
    '  if (uHDOn == 1) {\n' +
    '    ivec2 ip = ivec2(floor(p));\n' +
    '    ivec2 v0 = ivec2(uView.xy), v1 = ivec2(uView.xy + uView.zw);\n' +
    '    ivec2 bg = ip + ivec2(uMap);\n' +
    '    if (all(greaterThanEqual(ip, v0)) && all(lessThan(ip, v1)) && all(greaterThanEqual(bg, ivec2(0))) && all(lessThan(bg, ivec2(uBgSize)))) {\n' +
    '      uint bi = texelFetch(uBgIdx, bg, 0).r;\n' +
    '      if (idxAt(ip) == bi || isText(ip)) {\n' +
    '        int m = 0;\n' +
    '        for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {\n' +
    '          ivec2 q = ip + ivec2(dx, dy), qb = bg + ivec2(dx, dy);\n' +
    '          bool inside = all(greaterThanEqual(q, v0)) && all(lessThan(q, v1)) && all(greaterThanEqual(qb, ivec2(0))) && all(lessThan(qb, ivec2(uBgSize)));\n' +
    '          if (inside && (idxAt(q) == texelFetch(uBgIdx, qb, 0).r || isText(q))) m++;\n' +
    '        }\n' +
    '        float w = clamp(float(m - 5) / 4.0, 0.0, 1.0);\n' +
    '        vec3 hd = texture(uHD, (p + uMap) / uBgSize).rgb;\n' +
    // Follow palette fades and flashes: scale by how far the live palette
    // entry has moved from the background's own colour.
    '        vec3 orig = texelFetch(uBgPal, ivec2(int(bi), 0), 0).rgb;\n' +
    '        vec3 ratio = clamp((pal(bi) + 0.02) / (orig + 0.02), 0.0, 4.0);\n' +
    '        col = mix(low, clamp(hd * ratio, 0.0, 1.0), w);\n' +
    '      }\n' +
    '    }\n' +
    '  }\n' +
    '  if (uCharOn == 1) { vec4 ch = charColor(p); col = col * (1.0 - ch.a) + ch.rgb; }\n' +
    '  outColor = vec4(col, 1.0);\n' +
    '}';

  // Glyph pass: one quad per glyph, drawn in game coordinates.
  var GVS = '#version 300 es\n' +
    'in vec2 aPos; in vec2 aUV; in float aColor; in vec4 aClip;\n' +
    'uniform vec2 uGame;\n' +
    'out vec2 vUV; out vec2 vGame; flat out int vColor; flat out vec4 vClip;\n' +
    'void main() {\n' +
    '  vUV = aUV; vGame = aPos; vColor = int(aColor + 0.5); vClip = aClip;\n' +
    '  gl_Position = vec4(aPos.x / uGame.x * 2.0 - 1.0, 1.0 - aPos.y / uGame.y * 2.0, 0.0, 1.0);\n' +
    '}';
  var GFS = '#version 300 es\n' +
    'precision highp float;\n' +
    'uniform sampler2D uAtlas; uniform sampler2D uPal;\n' +
    'in vec2 vUV; in vec2 vGame; flat in int vColor; flat in vec4 vClip;\n' +
    'out vec4 outColor;\n' +
    'void main() {\n' +
    '  if (vGame.x < vClip.x || vGame.y < vClip.y || vGame.x > vClip.z || vGame.y > vClip.w) discard;\n' +
    '  float d = texture(uAtlas, vUV).r;\n' +
    '  float w = max(fwidth(d) * 0.75, 0.002);\n' +
    '  float a = smoothstep(0.5 - w, 0.5 + w, d);\n' +
    '  if (a <= 0.0) discard;\n' +
    '  outColor = vec4(texelFetch(uPal, ivec2(vColor, 0), 0).bgr, a);\n' +
    '}';

  // Glyph atlas: each master bitmap becomes a smooth field (upscaled, then
  // blurred) whose 0.5 level is the letter's outline.
  var ATLAS = 4096, FIELD_K = 2, FIELD_PAD = 4;
  var glyphs = {}, byMaster = {}, pendingGlyphs = [], shelf = { x: 0, y: 0, h: 0 };
  var gprog = null, guni = {}, gvao = null, gbuf = null, vao = null;
  var text = { n: 0, recs: null, maskPtr: 0 };

  function makeField(px, mw, mh) {
    var k = FIELD_K, P = FIELD_PAD, fw = mw * k + 2 * P, fh = mh * k + 2 * P;
    var a = new Float32Array(fw * fh), b = new Float32Array(fw * fh);
    for (var y = 0; y < mh * k; y++) for (var x = 0; x < mw * k; x++)
      a[(y + P) * fw + x + P] = px[((y / k) | 0) * mw + ((x / k) | 0)] ? 1 : 0;
    // Separable Gaussian, sigma 0.6 master pixels.
    var sig = 0.6 * k, r = Math.ceil(sig * 3), ker = [], ks = 0;
    for (var i = -r; i <= r; i++) { var v = Math.exp(-i * i / (2 * sig * sig)); ker.push(v); ks += v; }
    for (i = 0; i < ker.length; i++) ker[i] /= ks;
    for (y = 0; y < fh; y++) for (x = 0; x < fw; x++) {
      var t = 0;
      for (i = -r; i <= r; i++) { var xx = x + i; if (xx >= 0 && xx < fw) t += a[y * fw + xx] * ker[i + r]; }
      b[y * fw + x] = t;
    }
    var out = new Uint8Array(fw * fh);
    for (y = 0; y < fh; y++) for (x = 0; x < fw; x++) {
      t = 0;
      for (i = -r; i <= r; i++) { var yy = y + i; if (yy >= 0 && yy < fh) t += b[yy * fw + x] * ker[i + r]; }
      out[y * fw + x] = Math.max(0, Math.min(255, Math.round(t * 255)));
    }
    return { data: out, w: fw, h: fh };
  }
  function addGlyph(g) {
    if (byMaster[g.master]) { glyphs[g.id] = byMaster[g.master]; return; }
    var f = makeField(g.px, g.mw, g.mh);
    if (shelf.x + f.w > ATLAS) { shelf.x = 0; shelf.y += shelf.h + 1; shelf.h = 0; }
    if (shelf.y + f.h > ATLAS) return; // Atlas full: this glyph stays as drawn.
    gl.activeTexture(gl.TEXTURE6);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, shelf.x, shelf.y, f.w, f.h, gl.RED, gl.UNSIGNED_BYTE, f.data);
    glyphs[g.id] = byMaster[g.master] = { u0: shelf.x / ATLAS, v0: shelf.y / ATLAS, u1: (shelf.x + f.w) / ATLAS, v1: (shelf.y + f.h) / ATLAS,
      mw: g.mw, mh: g.mh };
    shelf.x += f.w + 1; shelf.h = Math.max(shelf.h, f.h);
  }
  Module.psychoTextGlyph = function (id, ptr, w, h, master) {
    pendingGlyphs.push({ id: id, px: HEAPU8.slice(ptr, ptr + w * h), mw: w, mh: h, master: master });
  };
  // Called after a snapshot restore: glyph ids now refer to the restored game.
  Module.psychoTextReset = function () {
    glyphs = {}; byMaster = {}; pendingGlyphs = []; shelf = { x: 0, y: 0, h: 0 };
  };
  Module.psychoTextFrame = function (recPtr, n, maskPtr) {
    text.n = n; text.maskPtr = maskPtr;
    text.recs = n ? HEAP32.slice(recPtr >> 2, (recPtr >> 2) + n * 10) : null;
  };

  function initGL() {
    canvas = document.getElementById('hdcanvas');
    if (!canvas) { failed = true; return false; }
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, premultipliedAlpha: false });
    if (!gl) { failed = true; console.warn('Psycho HD: no WebGL2'); return false; }
    function sh(type, src) {
      var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    }
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    } catch (e) { console.warn('Psycho HD: shader failed', e); failed = true; return false; }
    gl.useProgram(prog);
    ['uFrame', 'uPal', 'uBgIdx', 'uBgPal', 'uHD', 'uGame', 'uOut', 'uView', 'uMap', 'uBgSize', 'uHDOn', 'uMode', 'uTextOn', 'uTextMask', 'uCharOn', 'uCharK', 'uChar'].forEach(function (n) {
      uni[n] = gl.getUniformLocation(prog, n);
    });
    vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    try {
      gprog = gl.createProgram();
      gl.attachShader(gprog, sh(gl.VERTEX_SHADER, GVS)); gl.attachShader(gprog, sh(gl.FRAGMENT_SHADER, GFS));
      gl.linkProgram(gprog);
      if (!gl.getProgramParameter(gprog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(gprog));
      ['uGame', 'uAtlas', 'uPal'].forEach(function (n) { guni[n] = gl.getUniformLocation(gprog, n); });
      gvao = gl.createVertexArray(); gl.bindVertexArray(gvao);
      gbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, gbuf);
      var stride = 9 * 4;
      [['aPos', 2, 0], ['aUV', 2, 8], ['aColor', 1, 16], ['aClip', 4, 20]].forEach(function (a) {
        var l = gl.getAttribLocation(gprog, a[0]);
        gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, a[1], gl.FLOAT, false, stride, a[2]);
      });
    } catch (e) { console.warn('Psycho text: shader failed', e); gprog = null; }
    gl.bindVertexArray(null);
    gl.useProgram(prog);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    tex.frame = makeTex(0, gl.NEAREST); tex.pal = makeTex(1, gl.NEAREST);
    tex.bgIdx = makeTex(2, gl.NEAREST); tex.bgPal = makeTex(3, gl.NEAREST); tex.hd = makeTex(4, gl.LINEAR);
    gl.uniform1i(uni.uFrame, 0); gl.uniform1i(uni.uPal, 1); gl.uniform1i(uni.uBgIdx, 2);
    gl.uniform1i(uni.uBgPal, 3); gl.uniform1i(uni.uHD, 4); gl.uniform1i(uni.uTextMask, 5);
    tex.textMask = makeTex(5, gl.NEAREST); tex.atlas = makeTex(6, gl.LINEAR);
    tex.chars = makeTex(7, gl.NEAREST); gl.uniform1i(uni.uChar, 7);
    gl.activeTexture(gl.TEXTURE7); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, 1, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, new Uint8Array(1));
    gl.activeTexture(gl.TEXTURE5); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, 1, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, new Uint8Array(1));
    ATLAS = Math.min(ATLAS, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    gl.activeTexture(gl.TEXTURE6); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, ATLAS, ATLAS, 0, gl.RED, gl.UNSIGNED_BYTE, null);
    // Placeholders so every sampler is complete before a level loads.
    gl.activeTexture(gl.TEXTURE2); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, 1, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, new Uint8Array(1));
    gl.activeTexture(gl.TEXTURE3); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.activeTexture(gl.TEXTURE4); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); gl = null; failed = true; hide(); });
    return true;
  }
  function makeTex(unit, filter) {
    var t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  // Download (once) and decode one level's upscaled art and index map.
  function loadLevel(name) {
    if (levels[name]) return levels[name];
    var info = manifest.levels[name], v = encodeURIComponent(manifest.version || '');
    var L = levels[name] = { name: name, info: info, ready: false, failed: false };
    var maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    var idx = fetch('data/hd/' + name + '.idx.gz?v=' + v).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    });
    var img = fetch('data/hd/' + name + '.webp?v=' + v).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.blob();
    }).then(function (b) {
      var w = info.w * info.scale, h = info.h * info.scale, k = Math.min(1, maxTex / Math.max(w, h));
      var opts = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
      if (k < 1) { opts.resizeWidth = Math.floor(w * k); opts.resizeHeight = Math.floor(h * k); opts.resizeQuality = 'high'; }
      return createImageBitmap(b, opts);
    });
    Promise.all([idx, img]).then(function (r) {
      L.idx = new Uint8Array(r[0]); L.img = r[1];
      if (L.idx.length !== info.w * info.h) throw new Error('index map size');
      L.ready = true;
    }).catch(function (e) { console.warn('Psycho HD: could not load ' + name, e); L.failed = true; });
    return L;
  }
  function bindLevel(L) {
    if (current === L) return;
    var info = L.info;
    gl.activeTexture(gl.TEXTURE2);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, info.w, info.h, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, L.idx);
    var p = new Uint8Array(1024);
    for (var i = 0; i < 256; i++) { p[i * 4] = info.pal[i * 3]; p[i * 4 + 1] = info.pal[i * 3 + 1]; p[i * 4 + 2] = info.pal[i * 3 + 2]; p[i * 4 + 3] = 255; }
    gl.activeTexture(gl.TEXTURE3);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, p);
    gl.activeTexture(gl.TEXTURE4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, L.img);
    gl.uniform2f(uni.uBgSize, info.w, info.h);
    current = L;
    // The texture now holds the art: free the decoded copy, and forget other
    // levels (they come back from the HTTP cache if needed).
    if (L.img && L.img.close) L.img.close();
    L.img = null;
    Object.keys(levels).forEach(function (n) { if (levels[n] !== L && levels[n].ready) delete levels[n]; });
  }

  // Draw the frame's glyphs over the composed frame.
  function drawGlyphs(recs, n, W, H) {
    var v = new Float32Array(n * 6 * 9), k = 0;
    for (var i = 0; i < n; i++) {
      var r = recs.subarray(i * 10, i * 10 + 10), g = glyphs[r[9]];
      if (!g) continue;
      // The atlas entry is the master plus padding; map it onto the glyph's
      // rectangle the way the engine scaled the master into it.
      var sx = r[2] / g.mw, sy = r[3] / g.mh, pad = FIELD_PAD / FIELD_K;
      var x0 = r[0] - pad * sx, y0 = r[1] - pad * sy, x1 = r[0] + r[2] + pad * sx, y1 = r[1] + r[3] + pad * sy;
      var quad = [[x0, y0, g.u0, g.v0], [x1, y0, g.u1, g.v0], [x0, y1, g.u0, g.v1],
        [x0, y1, g.u0, g.v1], [x1, y0, g.u1, g.v0], [x1, y1, g.u1, g.v1]];
      for (var q = 0; q < 6; q++) {
        v[k++] = quad[q][0]; v[k++] = quad[q][1]; v[k++] = quad[q][2]; v[k++] = quad[q][3];
        v[k++] = r[8]; v[k++] = r[4]; v[k++] = r[5]; v[k++] = r[6]; v[k++] = r[7];
      }
    }
    if (!k) return;
    gl.useProgram(gprog); gl.bindVertexArray(gvao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gbuf);
    gl.bufferData(gl.ARRAY_BUFFER, v.subarray(0, k), gl.STREAM_DRAW);
    gl.uniform2f(guni.uGame, W, H); gl.uniform1i(guni.uAtlas, 6); gl.uniform1i(guni.uPal, 1);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, k / 9);
    gl.disable(gl.BLEND); gl.bindVertexArray(null); gl.useProgram(prog);
  }

  function hide() { if (canvas) canvas.style.visibility = 'hidden'; }

  // The engine's HD character layer for this frame (webchars.cpp). Only the
  // rectangle (x0, y0)-(x1, y1) has characters; outside it the layer is
  // empty, so upload that plus whatever the last upload covered.
  Module.psychoCharFrame = function (ptr, k, x0, y0, x1, y1, W, H) {
    chars.on = false;
    if (failed || (!gl && !initGL())) return;
    var w = W * k, h = H * k;
    gl.activeTexture(gl.TEXTURE7);
    if (chars.w !== w || chars.h !== h) {
      chars.w = w; chars.h = h; chars.k = k; chars.prev = null;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, w, h, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, new Uint8Array(w * h));
    }
    if (!ptr) return;
    var r = [x0, y0, x1, y1], p = chars.prev;
    if (p) r = [Math.min(r[0], p[0]), Math.min(r[1], p[1]), Math.max(r[2], p[2]), Math.max(r[3], p[3])];
    r = [Math.max(0, r[0]), Math.max(0, r[1]), Math.min(w, r[2]), Math.min(h, r[3])];
    if (r[2] > r[0] && r[3] > r[1]) {
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, w);
      var off = ptr + r[1] * w + r[0], len = (r[3] - r[1] - 1) * w + (r[2] - r[0]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, r[0], r[1], r[2] - r[0], r[3] - r[1], gl.RED_INTEGER, gl.UNSIGNED_BYTE, HEAPU8.subarray(off, off + len));
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    }
    chars.prev = [x0, y0, x1, y1];
    chars.k = k;
    chars.on = true;
  };

  Module.psychoHDFrame = function (framePtr, W, H, palPtr, fresh, hood, sx, sy, vw, vh, fx, fy) {
    // Testing aid: the last call's arguments.
    Module.psychoHDLast = { framePtr: framePtr, W: W, H: H, fresh: fresh, hood: hood, sx: sx, sy: sy, vw: vw, vh: vh, fx: fx, fy: fy, levels: levels };
    var wantHD = !!manifest && Module.psychoArt !== 'original';
    var wantText = Module.psychoText !== 'original' && text.n > 0;
    var nText = wantText ? text.n : 0, recs = text.recs, maskPtr = text.maskPtr;
    text.n = 0; // Used once: the engine reports again before every frame.
    var charOn = chars.on ? 1 : 0;
    chars.on = false; // Likewise.
    if (failed || (!wantHD && !wantText && !charOn)) { hide(); return; }
    if (!gl && !initGL()) { hide(); return; }
    var game = document.getElementById('canvas');
    var dpr = window.devicePixelRatio || 1;
    var ow = Math.min(4096, Math.max(1, Math.round(game.clientWidth * dpr)));
    var oh = Math.min(4096, Math.max(1, Math.round(game.clientHeight * dpr)));
    if (!game.clientWidth) { hide(); return; }
    if (canvas.width !== ow || canvas.height !== oh) { canvas.width = ow; canvas.height = oh; }
    canvas.style.width = game.style.width; canvas.style.height = game.style.height;
    gl.viewport(0, 0, ow, oh);
    gl.useProgram(prog); gl.bindVertexArray(vao); gl.disable(gl.BLEND);

    gl.activeTexture(gl.TEXTURE0);
    if (W !== frameW || H !== frameH) {
      frameW = W; frameH = H;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, W, H, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, null);
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RED_INTEGER, gl.UNSIGNED_BYTE, HEAPU8.subarray(framePtr, framePtr + W * H));
    gl.activeTexture(gl.TEXTURE1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, HEAPU8.subarray(palPtr, palPtr + 1024));

    var textOn = 0;
    if (nText && gprog) {
      gl.activeTexture(gl.TEXTURE5);
      if (tex.maskW !== W || tex.maskH !== H) {
        tex.maskW = W; tex.maskH = H;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, W, H, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, null);
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RED_INTEGER, gl.UNSIGNED_BYTE, HEAPU8.subarray(maskPtr, maskPtr + W * H));
      while (pendingGlyphs.length) addGlyph(pendingGlyphs.shift());
      textOn = 1;
    }
    gl.uniform1i(uni.uTextOn, textOn);
    gl.uniform1i(uni.uCharOn, charOn);
    gl.uniform1f(uni.uCharK, chars.k);

    var on = 0;
    if (wantHD && fresh && hood && manifest.levels[hood]) {
      var L = loadLevel(hood);
      if (L.ready) { bindLevel(L); on = 1; }
    }
    gl.uniform2f(uni.uGame, W, H);
    gl.uniform2f(uni.uOut, ow, oh);
    gl.uniform4f(uni.uView, fx, fy, vw, vh);
    gl.uniform2f(uni.uMap, sx - fx, sy - fy);
    gl.uniform1i(uni.uHDOn, on);
    gl.uniform1i(uni.uMode, Module.psychoScaling === 'pixel' ? 1 : Module.psychoScaling === 'smooth' ? 2 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (textOn) drawGlyphs(recs, nText, W, H);
    canvas.style.visibility = 'visible';
  };
})();
