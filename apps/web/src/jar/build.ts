import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

import { drawCoinFace } from './textures';

// What both pictures of the jar are made of: the studio, the glass, the lid and the dollars.

const COIN = { r: 0.37, h: 0.095 };

/** A small photo studio: soft boxes for highlights and dark cards that give the glass its edges. */
export function makeRoom(renderer: THREE.WebGLRenderer) {
  const room = new THREE.Scene();
  const card = (color: string, power: number, w: number, h: number, p: [number, number, number]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(...p);
    m.lookAt(0, 1, 0);
    room.add(m);
  };
  room.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff0b8').multiplyScalar(0.72), side: THREE.BackSide })));
  card('#ffffff', 7, 5, 9, [-9, 6, 5]);
  card('#ffffff', 5, 7, 3, [2, 11, 3]);
  card('#ffffff', 3.4, 2.4, 9, [10, 4, 2]);
  card('#a8841c', 1, 2.4, 12, [-7.6, 2, -5]);
  card('#a8841c', 1, 2.4, 12, [7.6, 2, -5]);
  card('#4b5a4a', 1, 1.1, 12, [5.5, 2, 8.5]);
  card('#4b5a4a', 1, 0.9, 12, [-3.8, 2, 9.4]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const map = pmrem.fromScene(room, 0.02).texture;
  pmrem.dispose();
  return map;
}

/** A sun from the left, with soft shadows. */
export function makeSun() {
  const sun = new THREE.DirectionalLight('#ffffff', 2.1);
  sun.position.set(-5.5, 9, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 7;
  sun.shadow.blurSamples = 16;
  Object.assign(sun.shadow.camera, { left: -6, right: 7, top: 7, bottom: -4, near: 1, far: 26 });
  return [sun, new THREE.AmbientLight('#ffffff', 0.35)];
}

/** The jar with its band and its lid. Where it stands is up to the picture. */
export function makeJar(band: HTMLCanvasElement) {
  const jar = new THREE.Group();
  const lid = new THREE.Group();
  // The outline runs up the outside and down the inside, so the glass has a real thickness.
  const outer = profile([[0, 0], [1.26, 0, 0.16], [1.26, 2.82, 0.34], [0.99, 2.98, 0.12], [0.99, 3.14, 0.02], [1.09, 3.14, 0.06], [1.09, 3.32, 0.07], [0.92, 3.32, 0.05]]);
  const inner = profile([[0.92, 3.32, 0.05], [0.92, 2.94, 0.12], [1.19, 2.78, 0.3], [1.19, 0.12, 0.14], [0, 0.12]]);
  const glass = new THREE.Mesh(
    new THREE.LatheGeometry([...outer, ...inner], 128),
    new THREE.MeshPhysicalMaterial({
      color: '#ffffff', roughness: 0.045, metalness: 0, transmission: 1, thickness: 0.22, ior: 1.34,
      attenuationColor: '#8fd6ea', attenuationDistance: 1.7, specularIntensity: 1, envMapIntensity: 1.3,
    }),
  );
  glass.renderOrder = 2;
  jar.add(glass);

  const foilMap = new THREE.CanvasTexture(band);
  foilMap.colorSpace = THREE.SRGBColorSpace;
  foilMap.anisotropy = 8;
  foilMap.wrapS = THREE.RepeatWrapping;
  const foil = new THREE.Mesh(
    new THREE.CylinderGeometry(1.275, 1.275, 0.5, 128, 1, true),
    new THREE.MeshStandardMaterial({ map: foilMap, metalness: 0.92, roughness: 0.34, envMapIntensity: 1.25, side: THREE.DoubleSide }),
  );
  foil.position.y = 0.35;
  foil.rotation.y = -0.78;
  foil.castShadow = true;
  const brass = new THREE.MeshStandardMaterial({ color: '#e2b04a', metalness: 1, roughness: 0.26, envMapIntensity: 1.25 });
  const ring = (y: number) => {
    const t = new THREE.Mesh(new THREE.TorusGeometry(1.277, 0.022, 12, 128), brass);
    t.rotation.x = Math.PI / 2;
    t.position.y = y;
    return t;
  };
  jar.add(foil, ring(0.1), ring(0.6));

  const cork = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.86, 0.34, 64), new THREE.MeshStandardMaterial({ color: '#17202b', roughness: 0.55 }));
  cork.position.y = 3.24;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.08, 1.08, 0.12, 96), new THREE.MeshStandardMaterial({ color: '#17202b', roughness: 0.42 }));
  cap.position.y = 3.4;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.14, 48), brass);
  collar.position.y = 3.52;
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 24), brass);
  rod.position.y = 2.95;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.235, 48, 32), brass);
  ball.position.y = 4.32;
  lid.add(cork, cap, collar, rod, ball);
  for (let i = 0; i < 5; i++) {
    const link = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.017, 10, 24), brass);
    link.position.y = 1.62 - i * 0.092;
    link.rotation.y = i % 2 ? Math.PI / 2 : 0;
    link.scale.y = 1.25;
    lid.add(link);
  }
  lid.traverse((o) => {
    o.castShadow = true;
  });
  jar.add(lid);
  return { jar, lid, foil, brass };
}

export function makeCoins(mark: CanvasImageSource, count: number) {
  const face = new THREE.CanvasTexture(drawCoinFace(mark));
  face.colorSpace = THREE.SRGBColorSpace;
  face.anisotropy = 8;
  const side = new THREE.MeshPhysicalMaterial({ color: '#1444c9', roughness: 0.34, metalness: 0.15, clearcoat: 0.6 });
  const top = new THREE.MeshPhysicalMaterial({ map: face, roughness: 0.32, metalness: 0.1, clearcoat: 0.7, clearcoatRoughness: 0.2 });
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(COIN.r, COIN.r, COIN.h, 56), [side, top, top], count);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

/** Straight walls joined by round corners: each point is [radius, height, corner size]. */
function profile(points: [number, number, number?][]) {
  const out: THREE.Vector2[] = [];
  points.forEach(([x, y, r = 0], i) => {
    const before = points[i - 1];
    const after = points[i + 1];
    const here = new THREE.Vector2(x, y);
    if (!r || !before || !after) return out.push(here);
    const from = new THREE.Vector2(before[0], before[1]).sub(here);
    const to = new THREE.Vector2(after[0], after[1]).sub(here);
    const size = Math.min(r, from.length() / 2, to.length() / 2);
    const a = here.clone().add(from.setLength(size));
    const b = here.clone().add(to.setLength(size));
    out.push(...new THREE.QuadraticBezierCurve(a, here, b).getPoints(10));
  });
  return out;
}

/** The small brass eye on the lid that a lock goes through. */
export function makeHasp(brass: THREE.Material, x = 0) {
  const hasp = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.07, 0.34, 3, 0.03), brass);
  const z = Math.sqrt(1.14 ** 2 - x * x);
  hasp.position.set(x, 3.4, z);
  hasp.rotation.y = Math.atan2(x, z);
  hasp.castShadow = true;
  return hasp;
}

/** Gives everything back to the graphics card. */
export function clear(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) mat.dispose();
  });
  renderer.dispose();
}

/**
 * Watches how long the pictures take. A picture that is slow makes the whole page slow, so first it gets simpler, and if that
 * does not help it stands still.
 */
export class Pace {
  private times: number[] = [];
  private tried = false;

  constructor(private renderer: THREE.WebGLRenderer) {}

  /** Takes the time since the last picture, in seconds. False when the picture should stop. */
  keeps(seconds: number): boolean {
    this.times.push(seconds);
    // The first ones are slow everywhere, because the graphics card is still getting ready.
    if (this.times.length < 13) return true;
    const middle = this.times.slice(4).sort((a, b) => a - b)[4]!;
    this.times = [];
    if (middle < 0.075) return true;
    if (this.tried || middle > 0.2) return middle < 0.11;
    this.tried = true;
    this.renderer.setPixelRatio(Math.min(1, this.renderer.getPixelRatio()) * 0.7);
    this.renderer.shadowMap.enabled = false;
    return true;
  }
}

/** A computer without a graphics card draws each picture with its processor, and then the page has no time for anything else. */
export function hasCard(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl && !/swiftshader|llvmpipe|software|basic render/i.test(name);
}
