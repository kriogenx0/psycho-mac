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

export const SUN_DIR = new THREE.Vector3(-0.62, 0.72, 0.30).normalize();   // as tools/forge/scene.py

export function setupRenderer(renderer) {
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
}

// Sky light: render a physical sky into a PMREM environment map.
export function setupSky(renderer, scene) {
  const sky = new Sky();
  sky.scale.setScalar(10000);
  const u = sky.material.uniforms;
  u.turbidity.value = 3.2;
  u.rayleigh.value = 1.3;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.8;
  u.sunPosition.value.copy(SUN_DIR).multiplyScalar(1000);
  const skyScene = new THREE.Scene();
  skyScene.add(sky);
  // Bounce light from the ground: a warm grey-green floor under the sky.
  const floor = new THREE.Mesh(new THREE.CircleGeometry(9000, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.17, 0.19, 0.13) }));
  floor.position.y = -10;
  skyScene.add(floor);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(skyScene, 0, 1, 20000);
  scene.environment = rt.texture;
  scene.environmentIntensity = 0.7;
  scene.background = new THREE.Color(0x8fa9bf);
  pmrem.dispose();
  return rt;
}

export function setupSun(scene) {
  const sun = new THREE.DirectionalLight(new THREE.Color().setRGB(1.0, 0.93, 0.82), 3.9);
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
    this.composer.addPass(new OutputPass());
    this.enabled = true;
  }
  setSize(w, h, ratio) {
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
  }
  render(renderer, scene, camera) {
    if (this.enabled) this.composer.render();
    else renderer.render(scene, camera);
  }
}
