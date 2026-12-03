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
// Page settings it reads: Module.psychoArt ('ai' | 'original') and
// Module.psychoScaling ('sharp' | 'pixel' | 'smooth').
(function () {
  var canvas = null, gl = null, prog = null, uni = {}, tex = {}, failed = false;
  var manifest = null, levels = {}, current = null;
  var frameW = 0, frameH = 0;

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
    'uniform int uHDOn; uniform int uMode;\n' +
    'out vec4 outColor;\n' +
    // The engine's palette is stored as B,G,R,A bytes.
    'vec3 pal(uint i) { return texelFetch(uPal, ivec2(int(i), 0), 0).bgr; }\n' +
    'uint idxAt(ivec2 q) { q = clamp(q, ivec2(0), ivec2(uGame) - 1); return texelFetch(uFrame, q, 0).r; }\n' +
    'vec3 colAt(ivec2 q) { return pal(idxAt(q)); }\n' +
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
    '      if (idxAt(ip) == bi) {\n' +
    '        int m = 0;\n' +
    '        for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {\n' +
    '          ivec2 q = ip + ivec2(dx, dy), qb = bg + ivec2(dx, dy);\n' +
    '          bool inside = all(greaterThanEqual(q, v0)) && all(lessThan(q, v1)) && all(greaterThanEqual(qb, ivec2(0))) && all(lessThan(qb, ivec2(uBgSize)));\n' +
    '          if (inside && idxAt(q) == texelFetch(uBgIdx, qb, 0).r) m++;\n' +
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
    '  outColor = vec4(col, 1.0);\n' +
    '}';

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
    ['uFrame', 'uPal', 'uBgIdx', 'uBgPal', 'uHD', 'uGame', 'uOut', 'uView', 'uMap', 'uBgSize', 'uHDOn', 'uMode'].forEach(function (n) {
      uni[n] = gl.getUniformLocation(prog, n);
    });
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    tex.frame = makeTex(0, gl.NEAREST); tex.pal = makeTex(1, gl.NEAREST);
    tex.bgIdx = makeTex(2, gl.NEAREST); tex.bgPal = makeTex(3, gl.NEAREST); tex.hd = makeTex(4, gl.LINEAR);
    gl.uniform1i(uni.uFrame, 0); gl.uniform1i(uni.uPal, 1); gl.uniform1i(uni.uBgIdx, 2);
    gl.uniform1i(uni.uBgPal, 3); gl.uniform1i(uni.uHD, 4);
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

  function hide() { if (canvas) canvas.style.visibility = 'hidden'; }

  Module.psychoHDFrame = function (framePtr, W, H, palPtr, fresh, hood, sx, sy, vw, vh, fx, fy) {
    // Testing aid: the last call's arguments.
    Module.psychoHDLast = { framePtr: framePtr, W: W, H: H, fresh: fresh, hood: hood, sx: sx, sy: sy, vw: vw, vh: vh, fx: fx, fy: fy, levels: levels };
    if (!manifest || Module.psychoArt === 'original' || failed) { hide(); return; }
    if (!gl && !initGL()) { hide(); return; }
    var game = document.getElementById('canvas');
    var dpr = window.devicePixelRatio || 1;
    var ow = Math.min(4096, Math.max(1, Math.round(game.clientWidth * dpr)));
    var oh = Math.min(4096, Math.max(1, Math.round(game.clientHeight * dpr)));
    if (!game.clientWidth) { hide(); return; }
    if (canvas.width !== ow || canvas.height !== oh) { canvas.width = ow; canvas.height = oh; }
    canvas.style.width = game.style.width; canvas.style.height = game.style.height;
    gl.viewport(0, 0, ow, oh);

    gl.activeTexture(gl.TEXTURE0);
    if (W !== frameW || H !== frameH) {
      frameW = W; frameH = H;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, W, H, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, null);
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RED_INTEGER, gl.UNSIGNED_BYTE, HEAPU8.subarray(framePtr, framePtr + W * H));
    gl.activeTexture(gl.TEXTURE1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, HEAPU8.subarray(palPtr, palPtr + 1024));

    var on = 0;
    if (fresh && hood && manifest.levels[hood]) {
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
    canvas.style.visibility = 'visible';
  };
})();
