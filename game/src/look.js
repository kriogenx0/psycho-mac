// The look: physically based rendering setup for the native edition.
//
// - Light: a sun with soft shadows plus image-based sky light (a physical sky
//   rendered to an environment map), no flat ambient fill.
// - Post: ground-truth ambient occlusion (GTAO), multisampled edges,
//   filmic tone mapping in the output pass.

import * as THREE from 'three';
import { Sky } from '../vendor/objects/Sky.js';
import { EffectComposer } from '../vendor/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/postprocessing/RenderPass.js';
import { GTAOPass } from '../vendor/postprocessing/GTAOPass.js';
import { OutputPass } from '../vendor/postprocessing/OutputPass.js';
import { ShaderPass } from '../vendor/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from '../vendor/postprocessing/UnrealBloomPass.js';

// Late afternoon going on dusk: a low, warm sun from the west-northwest,
// long shadows reaching east; the street lamps are already on. Shadows fall east and towards the camera.
export const SUN_DIR = new THREE.Vector3(-0.80, 0.50, -0.22).normalize();

export function setupRenderer(renderer) {
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 0.85;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
}

// Sky light: render a physical sky into a PMREM environment map.
export function setupSky(renderer, scene) {
  const sky = new Sky();
  sky.scale.setScalar(10000);
  const u = sky.material.uniforms;
  u.turbidity.value = 9;
  u.rayleigh.value = 2.2;
  u.mieCoefficient.value = 0.012;
  u.mieDirectionalG.value = 0.8;
  u.sunPosition.value.copy(SUN_DIR).multiplyScalar(1000);
  const skyScene = new THREE.Scene();
  skyScene.add(sky);
  // Bounce light from the ground: a warm grey-green floor under the sky.
  const floor = new THREE.Mesh(new THREE.CircleGeometry(9000, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.10, 0.10, 0.08) }));
  floor.position.y = -10;
  skyScene.add(floor);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(skyScene, 0, 1, 20000);
  scene.environment = rt.texture;
  scene.environmentIntensity = 0.42;
  scene.background = new THREE.Color(0x2c2f33);
  pmrem.dispose();
  return rt;
}

export function setupSun(scene) {
  const sun = new THREE.DirectionalLight(new THREE.Color().setRGB(1.0, 0.70, 0.46), 4.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const c = sun.shadow.camera;
  c.left = -900; c.right = 900; c.top = 900; c.bottom = -900; c.near = 10; c.far = 3000;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.8;
  sun.shadow.radius = 3;
  sun.shadow.blurSamples = 12;
  scene.add(sun); scene.add(sun.target);
  return sun;
}

// Keep the shadow frustum on what the camera sees.
export function aimSun(sun, target) {
  sun.position.copy(target).addScaledVector(SUN_DIR, 1400);
  sun.target.position.copy(target);
}

export class Post {
  constructor(renderer, scene, camera) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = new GTAOPass(scene, camera, size.x, size.y);
    this.ao.updateGtaoMaterial({ radius: 14, distanceExponent: 1.6, thickness: 4, scale: 1.2, samples: 12 });
    this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    this.ao.blendIntensity = 0.9;
    this.composer.addPass(this.ao);
    // Bloom only for what is truly bright: lamp heads, fire, muzzle flashes.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.45, 0.55, 1.1);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GRADE);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
    this.film = new ShaderPass(FILM);
    this.composer.addPass(this.film);
    this.enabled = true;
  }
  setSize(w, h, ratio) {
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
  }
  render(renderer, scene, camera) {
    this.film.uniforms.uTime.value = (this.film.uniforms.uTime.value + 0.0173) % 100;
    if (this.enabled) this.composer.render();
    else renderer.render(scene, camera);
  }
}

// Colour grade in linear light, before tone mapping: a little less
// saturation, cool shadows, warm highlights, deeper contrast.
const GRADE = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      vec3 col = mix(vec3(l), c.rgb, 0.78);
      // contrast around mid grey in log space
      vec3 lg = log2(max(col, 1e-5));
      lg = (lg + 2.47) * 1.14 - 2.47;
      col = exp2(lg);
      // split tone
      float t = smoothstep(0.02, 0.6, l);
      col *= mix(vec3(0.90, 0.97, 1.06), vec3(1.06, 0.99, 0.90), t);
      gl_FragColor = vec4(col, c.a);
    }`,
};

// After tone mapping: fine film grain and a soft vignette.
const FILM = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime; varying vec2 vUv;
    float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5;
      float v = smoothstep(0.85, 0.25, length(d * vec2(1.25, 1.0)));
      c.rgb *= mix(0.62, 1.0, v);
      float g = h(gl_FragCoord.xy + fract(uTime) * 917.0) - 0.5;
      c.rgb += g * 0.045 * (1.0 - c.rgb * 0.6);
      gl_FragColor = c;
    }`,
};

// Street lamps: a few real point lights that follow the camera to the
// nearest lamp heads (the light count stays fixed, so shaders never rebuild).
export class LampLights {
  constructor(scene, n = 6) {
    this.lights = [];
    for (let i = 0; i < n; i++) {
      const l = new THREE.PointLight(new THREE.Color().setRGB(1.0, 0.72, 0.42), 0, 300, 1.8);
      scene.add(l);
      this.lights.push(l);
    }
  }
  update(target, lamps) {
    if (!lamps || !lamps.length) return;
    const near = lamps.slice().sort((a, b) => a.distanceToSquared(target) - b.distanceToSquared(target));
    this.lights.forEach((l, i) => {
      const p = near[i];
      if (!p) { l.intensity = 0; return; }
      l.position.set(p.x, p.y - 4, p.z);
      l.intensity = 7000;
    });
  }
}
