// Physically based materials, generated in the browser.
//
// Every surface gets a tileable detail texture set made from procedural
// height fields: a colour multiplier (so the scene's own colours stay the
// base), a normal map and a roughness map. Sizes are in world units per
// tile (one unit is about 2.6 cm). Nothing is downloaded.

import * as THREE from 'three';

// --- tileable noise -------------------------------------------------------------

function hash(x, y, s) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Value noise with a lattice that repeats every p cells (so tiles wrap).
function pnoise(x, y, p, s, q = p) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const m = (a, P) => ((a % P) + P) % P;
  const x0 = m(xi, p), x1 = m(xi + 1, p), y0 = m(yi, q), y1 = m(yi + 1, q);
  const a = hash(x0, y0, s), b = hash(x1, y0, s), c = hash(x0, y1, s), d = hash(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// fbm over a tile: (u, v) in 0..1, base frequency f cells per tile.
function fbm(u, v, f, oct, s, gain = 0.5) {
  let acc = 0, amp = 1, tot = 0;
  for (let o = 0; o < oct; o++) {
    acc += amp * pnoise(u * f, v * f, f, s + o * 31);
    tot += amp; amp *= gain; f *= 2;
  }
  return acc / tot;
}

// Anisotropic fbm: fu cells across, fv cells down (both whole numbers).
function fbmA(u, v, fu, fv, oct, s) {
  let acc = 0, amp = 1, tot = 0;
  for (let o = 0; o < oct; o++) {
    acc += amp * pnoise(u * fu, v * fv, fu, s + o * 31, fv);
    tot += amp; amp *= 0.5; fu *= 2; fv *= 2;
  }
  return acc / tot;
}

const cellRand = (i, j, s) => hash(i, j, s);
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

// --- texture sets ---------------------------------------------------------------

// spec(u, v) -> [height, albedoMul (number or [r,g,b]), roughness]
function makeSet(name, res, spec, strength, opts = {}) {
  const n = res * res;
  const H = new Float32Array(n), R = new Float32Array(n);
  const A = new Uint8Array(n * 4), RG = new Uint8Array(n * 4), NM = new Uint8Array(n * 4);
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const k = j * res + i;
      const [h, a, r] = spec(i / res, j / res, i, j);
      H[k] = h; R[k] = r;
      const rgb = Array.isArray(a) ? a : [a, a, a];
      // Store the multiplier at half scale so it can brighten up to 2x.
      A[k * 4] = Math.max(0, Math.min(255, rgb[0] * 127.5));
      A[k * 4 + 1] = Math.max(0, Math.min(255, rgb[1] * 127.5));
      A[k * 4 + 2] = Math.max(0, Math.min(255, rgb[2] * 127.5));
      A[k * 4 + 3] = 255;
    }
  }
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const k = j * res + i;
      const l = j * res + ((i - 1 + res) % res), r = j * res + ((i + 1) % res);
      const d = ((j - 1 + res) % res) * res + i, u = ((j + 1) % res) * res + i;
      let nx = -(H[r] - H[l]) * strength, ny = -(H[u] - H[d]) * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      NM[k * 4] = (nx / len * 0.5 + 0.5) * 255;
      NM[k * 4 + 1] = (ny / len * 0.5 + 0.5) * 255;
      NM[k * 4 + 2] = (nz / len * 0.5 + 0.5) * 255;
      NM[k * 4 + 3] = 255;
      const rr = Math.max(0.04, Math.min(1, R[k])) * 255;
      RG[k * 4] = rr; RG[k * 4 + 1] = rr; RG[k * 4 + 2] = rr; RG[k * 4 + 3] = 255;
    }
  }
  const tex = (data, srgb) => {
    const t = new THREE.DataTexture(data, res, res, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { name, map: tex(A), normalMap: tex(NM), roughnessMap: tex(RG), ...opts };
}

// Detail sets by scene material name. `tile`: world units per texture repeat.
const DEFS = {
  siding: { tile: 46, res: 512, strength: 14, spec: (u, v) => {
    const b = v * 10, f = b - Math.floor(b), row = Math.floor(b);
    const lap = smooth(0, 0.12, f) * 0.85 + f * 0.15;          // shadow line under each board
    const grain = fbmA(u, v, 24, 10, 3, 11 + row);
    const dirt = fbm(u, v, 3, 3, 12);
    return [lap * 0.9 + grain * 0.05, (0.86 + 0.1 * grain + 0.06 * dirt) * (0.82 + 0.18 * smooth(0, 0.1, f)), 0.62 + 0.15 * dirt];
  } },
  brick: { tile: 43.2, res: 512, strength: 16, spec: (u, v) => {
    const rows = 12, cols = 6;
    const row = Math.floor(v * rows), fy = v * rows - row;
    const off = (row % 2) * 0.5;
    const cx = u * cols + off, col = Math.floor(cx), fx = cx - col;
    const mortar = Math.min(fx * 7.2, (1 - fx) * 7.2, fy * 3.0, (1 - fy) * 3.0);
    const m = smooth(0.25, 0.55, mortar);
    const t = 0.8 + 0.35 * cellRand(((col % cols) + cols) % cols, row, 21);
    const pit = fbm(u, v, 48, 3, 22);
    const a = m > 0.5 ? [t * (0.92 + 0.12 * pit), t * (0.9 + 0.1 * pit), t * (0.88 + 0.1 * pit)] : [1.35, 1.38, 1.4];
    return [m * 0.6 + pit * 0.12, a, m > 0.5 ? 0.82 : 0.95];
  } },
  stucco: { tile: 40, res: 512, strength: 6, spec: (u, v) => {
    const n = fbm(u, v, 32, 4, 31), m = fbm(u, v, 4, 3, 32);
    return [n * 0.7, 0.93 + 0.1 * m + 0.05 * n, 0.85];
  } },
  concrete: { tile: 60, res: 512, strength: 5, spec: (u, v) => {
    const n = fbm(u, v, 40, 4, 41), m = fbm(u, v, 5, 3, 42), pores = hash(Math.floor(u * 512), Math.floor(v * 512), 43) > 0.985 ? -0.5 : 0;
    return [n * 0.4 + pores, 0.9 + 0.14 * m + 0.05 * n, 0.8 + 0.1 * m];
  } },
  block: { tile: 64, res: 512, strength: 10, spec: (u, v) => {
    const rows = 8, row = Math.floor(v * rows), fy = v * rows - row;
    const cx = u * 4 + (row % 2) * 0.5, col = Math.floor(cx), fx = cx - col;
    const j = smooth(0.0, 0.06, Math.min(fx, 1 - fx, fy * 0.5, (1 - fy) * 0.5));
    const n = fbm(u, v, 40, 3, 51);
    return [j * 0.6 + n * 0.2, (0.85 + 0.2 * cellRand(((col % 4) + 4) % 4, row, 52)) * (0.7 + 0.3 * j), 0.88];
  } },
  shingle: { tile: 42, res: 512, strength: 18, spec: (u, v) => {
    const rows = 13, row = Math.floor(v * rows), fy = v * rows - row;
    const cx = u * 6 + (row % 2) * 0.5, col = Math.floor(cx), fx = cx - col;
    const gap = smooth(0.0, 0.04, Math.min(fx, 1 - fx));
    const lip = 1 - fy;                        // thick at the lower edge
    const grit = hash(Math.floor(u * 512), Math.floor(v * 512), 61);
    const t = 0.78 + 0.32 * cellRand(((col % 6) + 6) % 6, row, 62);
    const aged = fbm(u, v, 3, 3, 63);
    return [lip * 0.5 * gap + grit * 0.12, t * (0.75 + 0.25 * gap) * (0.9 + 0.2 * aged) * (0.88 + 0.2 * grit), 0.92];
  } },
  gravel: { tile: 50, res: 512, strength: 12, spec: (u, v) => {
    const g = hash(Math.floor(u * 170), Math.floor(v * 170), 71), n = fbm(u, v, 6, 3, 72);
    const s = fbm(u, v, 85, 2, 73);
    return [s * 0.8 + g * 0.2, (0.8 + 0.35 * g) * (0.85 + 0.25 * n), 0.95];
  } },
  wood: { tile: 30, res: 256, strength: 6, spec: (u, v) => {
    const g = fbmA(u, v, 4, 40, 3, 81), k = fbm(u, v, 3, 2, 82);
    return [g * 0.5, 0.85 + 0.25 * g * k, 0.75];
  } },
  bark: { tile: 24, res: 256, strength: 20, spec: (u, v) => {
    const r = fbmA(u, v, 18, 4, 4, 91);
    const ridge = 1 - Math.abs(r - 0.5) * 2;
    return [ridge, 0.6 + 0.6 * ridge, 0.95];
  } },
  paint: { tile: 40, res: 256, strength: 2, spec: (u, v) => {
    const n = fbm(u, v, 30, 3, 101), w = fbm(u, v, 4, 2, 102);
    return [n * 0.2, 0.96 + 0.06 * w, 0.45 + 0.2 * w];
  } },
  metal: { tile: 20, res: 256, strength: 3, spec: (u, v) => {
    const brush = fbmA(u, v, 64, 2, 2, 111), sc = hash(Math.floor(u * 256), Math.floor(v * 30), 112) > 0.97 ? 0.15 : 0;
    return [brush * 0.2, 0.95 + 0.08 * brush, 0.35 + 0.25 * brush + sc];
  } },
  carpaint: { tile: 30, res: 256, strength: 1, spec: (u, v) => {
    const n = fbm(u, v, 40, 2, 121);
    return [n * 0.1, 1.0, 0.25 + 0.1 * n];
  } },
  rubber: { tile: 10, res: 128, strength: 4, spec: (u, v) => [fbm(u, v, 30, 2, 131) * 0.3, 1.0, 0.9] },
  glass: { tile: 30, res: 256, strength: 0.5, spec: (u, v) => {
    const smudge = fbm(u, v, 6, 3, 141);
    return [0, 1.0, 0.04 + 0.12 * smoothstep(0.55, 0.8, smudge)];
  } },
  fabric: { tile: 6, res: 256, strength: 5, spec: (u, v, i, j) => {
    const w = ((i >> 2) + (j >> 2)) % 2 ? Math.sin(u * Math.PI * 128) : Math.sin(v * Math.PI * 128);
    const n = fbm(u, v, 8, 2, 151);
    return [w * 0.15 + n * 0.2, 0.92 + 0.08 * w + 0.06 * n, 0.85];
  } },
  skin: { tile: 4, res: 256, strength: 2, spec: (u, v) => {
    const p = hash(Math.floor(u * 256), Math.floor(v * 256), 161), n = fbm(u, v, 6, 3, 162);
    return [p * 0.1 + n * 0.2, 0.96 + 0.08 * n, 0.55 + 0.15 * n];
  } },
  leafcard: null,
};
function smoothstep(a, b, x) { return smooth(a, b, x); }

// Which detail set and which surface settings each scene material uses.
export const SURFACE = {
  siding: { set: 'siding' }, brick: { set: 'brick' }, stucco: { set: 'stucco' }, block: { set: 'block' },
  shingle: { set: 'shingle' }, gravel: { set: 'gravel' }, concrete: { set: 'concrete' },
  wood: { set: 'wood' }, bark: { set: 'bark' }, paint: { set: 'paint' }, door: { set: 'wood' },
  shutter: { set: 'wood' }, garage: { set: 'paint' }, awning: { set: 'fabric', tileMul: 1.5 },
  vent: { set: 'metal', metalness: 0.6 }, metal: { set: 'metal', metalness: 0.75 },
  carpaint: { set: 'carpaint', physical: { clearcoat: 1, clearcoatRoughness: 0.08 }, metalness: 0.05 },
  rubber: { set: 'rubber' }, glass: { set: 'glass', metalness: 0.0, glass: true },
  skin: { set: 'skin' }, fabric: { set: 'fabric' }, stone: { set: 'gravel', tileMul: 1.6 },
  leaf: { set: 'stucco', leaf: true }, lamp: { set: 'paint', glow: true }, sign: { set: 'paint', sign: true },
};

const cache = new Map();
export function detailSet(name) {
  if (!cache.has(name)) {
    const d = DEFS[name];
    cache.set(name, makeSet(name, d.res, d.spec, d.strength, { tile: d.tile }));
  }
  return cache.get(name);
}

// A material for scene triangles of one kind (base colour from vertex colours).
// Grime: large soft patches of dirt and wear, and a darker band of splash and
// damp up the first few feet of every wall, in world space so nothing repeats.
export const GRIME_FRAG = `
  {
    vec3 gp = vWPos;
    float gn = gNoise(gp.xz / 90.0 + gp.y / 160.0) * 0.6 + gNoise(gp.xz / 23.0 - gp.y / 31.0) * 0.4;
    float foot = 1.0 - smoothstep(0.0, 14.0, gp.y);
    float streak = gNoise(vec2(gp.x / 6.0 + gp.z / 6.0, gp.y / 60.0));
    diffuseColor.rgb *= mix(1.0, 0.68 + 0.2 * gn, foot * 0.8);
    diffuseColor.rgb *= 0.80 + 0.26 * gn - 0.08 * smoothstep(0.55, 0.9, streak) * step(4.0, gp.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.02, 0.97, 0.9), 0.5 * (1.0 - gn));
  }`;
const GNOISE = `
  varying vec3 vWPos;
  float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float gNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }`;
export function addWorldPos(sh) {
  sh.vertexShader = 'varying vec3 vWPos;\n' + sh.vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = GNOISE + '\n' + sh.fragmentShader;
}

export function sceneMaterial(kind, extra = {}) {
  const s = SURFACE[kind] || { set: 'stucco' };
  const set = detailSet(s.set);
  const P = s.physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const m = new P(Object.assign({
    vertexColors: true,
    map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap,
    roughness: 1, metalness: s.metalness || 0,
    normalScale: new THREE.Vector2(1, 1),
  }, s.physical || {}, extra));
  // The colour texture is a multiplier stored at half scale: undo that.
  const grime = !s.glow && !s.glass && !s.sign;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
      '#ifdef USE_MAP\n diffuseColor.rgb *= texture2D( map, vMapUv ).rgb * 2.0;\n#endif' + (grime ? GRIME_FRAG : ''));
    if (grime) addWorldPos(sh);
    // Glowing parts emit their own (vertex) colour: red tail lights stay red.
    if (s.glow) sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n totalEmissiveRadiance *= vColor.rgb * 1.2;\n#endif');
  };
  m.customProgramCacheKey = () => (s.glow ? 'glow' : grime ? 'grime' : 'plain');
  m.userData.tile = set.tile * (s.tileMul || 1);
  if (s.glass) { m.envMapIntensity = 0.8; }
  if (s.glow) { m.emissive = new THREE.Color(0xffffff); m.emissiveIntensity = 2.0; }
  return m;
}

// --- leaf cards: clusters of leaves with alpha, for trees, hedges and bushes ----

let leafTex = null;
export function leafTextures() {
  if (leafTex) return leafTex;
  const S = 256;
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const x = cv.getContext('2d');
  const nv = document.createElement('canvas'); nv.width = nv.height = S;
  const y = nv.getContext('2d');
  y.fillStyle = 'rgb(128,128,255)'; y.fillRect(0, 0, S, S);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 70; i++) {
    const r = 34 + rnd() * 92, a = rnd() * Math.PI * 2;
    const cx = S / 2 + Math.cos(a) * r * 0.85, cy = S / 2 + Math.sin(a) * r * 0.85;
    const len = 22 + rnd() * 16, wid = len * (0.42 + rnd() * 0.15), ang = rnd() * Math.PI * 2;
    const l = 0.7 + rnd() * 0.5, hue = rnd();
    for (const [ctx, isN] of [[x, false], [y, true]]) {
      ctx.save();
      ctx.translate(cx, cy); ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(-len / 2, 0);
      ctx.quadraticCurveTo(0, -wid, len / 2, 0);
      ctx.quadraticCurveTo(0, wid, -len / 2, 0);
      if (isN) {
        // Leaves tilt a little: a gradient across each leaf.
        const g = ctx.createLinearGradient(0, -wid, 0, wid);
        const tx = Math.cos(ang + 1.2) * 0.35, ty = Math.sin(ang + 1.2) * 0.35;
        g.addColorStop(0, `rgb(${(128 + tx * 127) | 0},${(128 + ty * 127) | 0},230)`);
        g.addColorStop(1, `rgb(${(128 - tx * 127) | 0},${(128 - ty * 127) | 0},230)`);
        ctx.fillStyle = g;
      } else {
        const g = 0.62 + 0.38 * l;
        ctx.fillStyle = `rgb(${(160 * g + hue * 40) | 0},${(205 * g) | 0},${(120 * g) | 0})`;
      }
      ctx.fill();
      if (!isN) {
        ctx.strokeStyle = 'rgba(40,60,20,0.35)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(-len / 2, 0); ctx.lineTo(len / 2, 0); ctx.stroke();
      }
      ctx.restore();
    }
  }
  const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const nrm = new THREE.CanvasTexture(nv); nrm.anisotropy = 4;
  leafTex = { map, normalMap: nrm };
  return leafTex;
}

export function leafMaterial() {
  const t = leafTextures();
  const m = new THREE.MeshStandardMaterial({
    map: t.map, normalMap: t.normalMap, alphaTest: 0.45, side: THREE.DoubleSide,
    roughness: 0.75, metalness: 0,
  });
  m.shadowSide = THREE.DoubleSide;
  return m;
}

// --- UVs ------------------------------------------------------------------------

// Planar UVs per triangle in world units / tile, along the surface: u runs
// horizontally along the face, v up (or north on flat faces).
export function surfaceUV(pos, nrm, tile, out, offset = 0) {
  const n = pos.length / 9;
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const ax = pos[o + 3] - pos[o], ay = pos[o + 4] - pos[o + 1], az = pos[o + 5] - pos[o + 2];
    const bx = pos[o + 6] - pos[o], by = pos[o + 7] - pos[o + 1], bz = pos[o + 8] - pos[o + 2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    // tangent = up x n (horizontal), bitangent = n x tangent
    let tx = nz, ty = 0, tz = -nx;
    let tl = Math.hypot(tx, tz);
    if (tl < 1e-3) { tx = 1; tz = 0; tl = 1; }
    tx /= tl; tz /= tl;
    const bx2 = ny * tz - nz * ty, by2 = nz * tx - nx * tz, bz2 = nx * ty - ny * tx;
    for (let k = 0; k < 3; k++) {
      const px = pos[o + k * 3], py = pos[o + k * 3 + 1], pz = pos[o + k * 3 + 2];
      out[offset + (t * 3 + k) * 2] = (px * tx + py * ty + pz * tz) / tile;
      out[offset + (t * 3 + k) * 2 + 1] = (px * bx2 + py * by2 + pz * bz2) / tile;
    }
  }
  return out;
}
