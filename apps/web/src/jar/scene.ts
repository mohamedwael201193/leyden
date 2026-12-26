import type * as Rapier from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

import { drawCoinFace, drawFoil, drawScreen, type ScreenState } from './textures';

export type SceneOptions = {
  ground: string;
  code: boolean[][];
  price: string;
  mark: HTMLImageElement;
  still?: boolean;
  onPaid?: () => void;
};

const COINS = 64;
const COIN = { r: 0.37, h: 0.095 };
const JAR = { r: 1.17, floor: 0.12, neck: 2.7 };
const LID_AWAY = 7;

/** The jar, its dollars and the shop's card machine. Plain three.js, so it stays small. */
export class JarScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(27, 1, 0.1, 60);
  private stage = new THREE.Group();
  private jar = new THREE.Group();
  private lid = new THREE.Group();
  private coins: THREE.InstancedMesh;
  private bodies: Rapier.RigidBody[] = [];
  private world?: Rapier.World;
  private screen: THREE.CanvasTexture;
  private screenCtx: CanvasRenderingContext2D;
  private bolts: Line2[] = [];
  private flash = new THREE.PointLight('#ffffff', 0, 9, 1.6);
  private knob = new THREE.Vector3();
  private target = new THREE.Vector3();
  private pointer = { x: 0, y: 0 };
  private tilt = { x: 0, z: 0 };
  private raf = 0;
  private clock = 0;
  private last = 0;
  private boltUntil = -1;
  private nextBolt = Infinity;
  private paidUntil = -1;
  /** The lid waits out of sight until every dollar is inside. */
  private lidY = LID_AWAY;
  private closing = false;
  private owed = 0;
  private visible = true;
  private resizer: ResizeObserver;
  private watcher: IntersectionObserver;

  constructor(private host: HTMLElement, canvas: HTMLCanvasElement, private options: SceneOptions) {
    const touch = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: options.still });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, touch ? 1.5 : 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(options.ground, 1);
    this.scene.environment = this.makeRoom();
    this.scene.add(this.stage);

    this.addLights();
    this.addFloor();
    this.addJar();
    this.coins = this.addCoins();
    const shop = this.addMachine();
    this.screen = shop.texture;
    this.screenCtx = shop.ctx;
    this.addBolt();

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    this.watcher = new IntersectionObserver(([e]) => {
      this.visible = e?.isIntersecting ?? true;
    });
    this.watcher.observe(host);
    host.addEventListener('pointermove', this.onMove, { passive: true });
    host.addEventListener('pointerleave', this.onLeave);
    host.addEventListener('pointerdown', this.onPress);
    this.resize();
  }

  async start() {
    const R = (await import('@dimforge/rapier3d-compat')).default;
    await R.init();
    const world = new R.World({ x: 0, y: -11, z: 0 });
    world.timestep = 1 / 60;
    this.world = world;
    const fixed = world.createRigidBody(R.RigidBodyDesc.fixed());
    world.createCollider(R.ColliderDesc.cuboid(2, 0.2, 2).setTranslation(0, JAR.floor - 0.2, 0).setFriction(0.5), fixed);
    const sides = 28;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const half = Math.tan(Math.PI / sides) * (JAR.r + 0.2) + 0.02;
      world.createCollider(
        R.ColliderDesc.cuboid(0.2, 4, half)
          .setTranslation(Math.cos(a) * (JAR.r + 0.2), 4, Math.sin(a) * (JAR.r + 0.2))
          .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a))
          .setFriction(0.15),
        fixed,
      );
    }
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < COINS; i++) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 3, rnd() * 3, rnd() * 3));
      const body = world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation((rnd() - 0.5) * 0.9, 3.2 + i * 0.2, (rnd() - 0.5) * 0.7)
          .setRotation(q)
          .setLinearDamping(0.12)
          .setAngularDamping(0.35)
          .setCcdEnabled(true),
      );
      world.createCollider(R.ColliderDesc.roundCylinder(COIN.h / 2 - 0.012, COIN.r - 0.012, 0.012).setFriction(0.42).setRestitution(0.12).setDensity(2), body);
      this.bodies.push(body);
    }
    if (this.options.still) {
      for (let i = 0; i < 700; i++) world.step();
      this.lidY = 0;
      this.placeCoins();
      this.setScreen('code');
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  /** Sends one spark from the jar to the shop. The page calls it when somebody presses the button. */
  strike() {
    if (this.boltUntil > this.clock || !this.closing) return;
    this.boltUntil = this.clock + 0.62;
    this.nextBolt = this.clock + 6.5;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.resizer.disconnect();
    this.watcher.disconnect();
    this.host.removeEventListener('pointermove', this.onMove);
    this.host.removeEventListener('pointerleave', this.onLeave);
    this.host.removeEventListener('pointerdown', this.onPress);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) mat.dispose();
    });
    this.world?.free();
    this.renderer.dispose();
  }

  private onMove = (e: PointerEvent) => {
    const r = this.host.getBoundingClientRect();
    this.pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    this.pointer.y = ((e.clientY - r.top) / r.height) * 2 - 1;
  };

  private onLeave = () => {
    this.pointer.x = 0;
    this.pointer.y = 0;
  };

  private onPress = () => {
    for (const b of this.bodies) {
      b.applyImpulse({ x: (Math.random() - 0.5) * 0.12, y: 0.16 + Math.random() * 0.16, z: (Math.random() - 0.5) * 0.12 }, true);
      b.applyTorqueImpulse({ x: (Math.random() - 0.5) * 0.02, y: 0, z: (Math.random() - 0.5) * 0.02 }, true);
    }
    this.strike();
  };

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const narrow = w / h < 1;
    // In a low window the jar steps back, so that its knob stays below the menu.
    const wide = Math.max(12.4, 10.5 / (1 - 184 / Math.max(h, 420)));
    this.camera.position.set(1.4, 3.7, narrow ? 15.4 : wide);
    this.camera.lookAt(0.62, 2.02, 0);
    this.camera.updateProjectionMatrix();
    for (const b of this.bolts) (b.material as LineMaterial).resolution.set(w, h);
    if (this.options.still && this.world) this.renderer.render(this.scene, this.camera);
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.visible || document.hidden) return;
    this.clock += dt;
    const ease = 1 - Math.exp(-dt * 5);
    this.tilt.z += (-this.pointer.x * 0.07 - this.tilt.z) * ease;
    this.tilt.x += (this.pointer.y * 0.05 - this.tilt.x) * ease;
    this.jar.rotation.set(this.tilt.x, 0, this.tilt.z);
    this.stage.rotation.y = this.pointer.x * 0.05;
    if (this.world) {
      // Gravity follows the jar's tilt, so the dollars slide when the jar leans.
      this.world.gravity = { x: Math.sin(this.tilt.z) * -11 * 3, y: -11, z: Math.sin(this.tilt.x) * 11 * 3 };
      // Physics follows real time, so slow screens see the same fall.
      this.owed += dt;
      for (; this.owed >= 1 / 60; this.owed -= 1 / 60) this.world.step();
      this.placeCoins();
      if (!this.closing && this.clock > 1.2 && this.bodies.every((b) => b.translation().y < JAR.neck)) {
        this.closing = true;
        this.nextBolt = this.clock + 1.3;
      }
    }
    if (this.closing) this.lidY += (0 - this.lidY) * (1 - Math.exp(-dt * 7));
    this.lid.position.y = this.lidY;
    if (this.clock > this.nextBolt) this.strike();
    this.updateBolt();
    this.renderer.render(this.scene, this.camera);
  };

  private placeCoins() {
    const m = new THREE.Matrix4();
    const one = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    this.bodies.forEach((b, i) => {
      const t = b.translation();
      const r = b.rotation();
      m.compose(p.set(t.x, t.y, t.z), q.set(r.x, r.y, r.z, r.w), one);
      this.coins.setMatrixAt(i, m);
    });
    this.coins.instanceMatrix.needsUpdate = true;
  }

  private updateBolt() {
    const on = this.clock < this.boltUntil;
    if (on) {
      const blink = Math.sin(this.clock * 70) > -0.55;
      this.lid.updateWorldMatrix(true, true);
      this.knob.set(0, 4.32, 0).applyMatrix4(this.jar.matrixWorld);
      const path = zigzag(this.knob, this.target, 5, 0.42);
      const fork = zigzag(path[13] ?? this.knob, new THREE.Vector3(1.1, 3.0, 1.2), 3, 0.3);
      this.bolts.forEach((line, i) => {
        line.visible = blink;
        const pts = i < 2 ? path : fork;
        line.geometry.dispose();
        line.geometry = new LineGeometry().setPositions(pts.flatMap((v) => [v.x, v.y, v.z]));
      });
      this.flash.intensity = blink ? 26 : 6;
      if (this.clock > this.boltUntil - 0.12 && this.paidUntil < this.clock) {
        this.paidUntil = this.clock + 4.1;
        this.setScreen('paid');
        this.options.onPaid?.();
      }
      return;
    }
    for (const line of this.bolts) line.visible = false;
    this.flash.intensity *= 0.8;
    if (this.paidUntil > 0 && this.clock > this.paidUntil) {
      this.paidUntil = -1;
      this.setScreen('code');
    }
  }

  private setScreen(state: ScreenState) {
    drawScreen(this.screenCtx, state, this.options.code, this.options.price);
    this.screen.needsUpdate = true;
  }

  private addLights() {
    const sun = new THREE.DirectionalLight('#ffffff', 2.1);
    sun.position.set(-5.5, 9, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 7;
    sun.shadow.blurSamples = 16;
    Object.assign(sun.shadow.camera, { left: -6, right: 7, top: 7, bottom: -4, near: 1, far: 26 });
    this.scene.add(sun, new THREE.AmbientLight('#ffffff', 0.35), this.flash);
    this.flash.position.set(1.2, 3.6, 1.4);
  }

  private addFloor() {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ color: '#5a3b00', opacity: 0.26 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.stage.add(floor);
  }

  private addJar() {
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
    this.jar.add(glass);

    const foilMap = new THREE.CanvasTexture(drawFoil());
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
    this.jar.add(foil, ring(0.1), ring(0.6));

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
    this.lid.add(cork, cap, collar, rod, ball);
    for (let i = 0; i < 5; i++) {
      const link = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.017, 10, 24), brass);
      link.position.y = 1.62 - i * 0.092;
      link.rotation.y = i % 2 ? Math.PI / 2 : 0;
      link.scale.y = 1.25;
      this.lid.add(link);
    }
    this.lid.traverse((o) => {
      o.castShadow = true;
    });
    this.jar.add(this.lid);
    this.jar.position.set(-0.75, 0.03, 0);
    this.stage.add(this.jar);
  }

  private addCoins() {
    const face = new THREE.CanvasTexture(drawCoinFace(this.options.mark));
    face.colorSpace = THREE.SRGBColorSpace;
    face.anisotropy = 8;
    const side = new THREE.MeshPhysicalMaterial({ color: '#1444c9', roughness: 0.34, metalness: 0.15, clearcoat: 0.6 });
    const top = new THREE.MeshPhysicalMaterial({ map: face, roughness: 0.32, metalness: 0.1, clearcoat: 0.7, clearcoatRoughness: 0.2 });
    const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(COIN.r, COIN.r, COIN.h, 56), [side, top, top], COINS);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.jar.add(mesh);
    return mesh;
  }

  private addMachine() {
    const g = new THREE.Group();
    const shell = new THREE.MeshPhysicalMaterial({ color: '#17202b', roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3 });
    const body = new THREE.Mesh(new RoundedBoxGeometry(1.5, 2.55, 0.42, 8, 0.17), shell);
    body.castShadow = true;
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 800;
    const ctx = canvas.getContext('2d')!;
    drawScreen(ctx, 'code', this.options.code, this.options.price);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 1.55), new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
    screen.position.set(0, 0.34, 0.2125);
    g.add(body, screen);
    const key = new RoundedBoxGeometry(0.31, 0.15, 0.1, 4, 0.045);
    const colors = ['#e23b2e', '#ffd21f', '#17a05b'];
    colors.forEach((c, i) => {
      const k = new THREE.Mesh(key, new THREE.MeshStandardMaterial({ color: c, roughness: 0.45 }));
      k.position.set((i - 1) * 0.42, -0.86, 0.22);
      g.add(k);
    });
    const slot = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.05, 0.12), new THREE.MeshStandardMaterial({ color: '#05080c' }));
    slot.position.set(0, 1.26, 0.06);
    g.add(slot);
    g.position.set(2.15, 1.3, 0.75);
    g.rotation.set(-0.13, -0.32, 0);
    this.stage.add(g);
    g.updateWorldMatrix(true, true);
    this.target.set(-0.35, 1.3, 0.1).applyMatrix4(g.matrixWorld);
    return { texture, ctx };
  }

  private addBolt() {
    const make = (color: string, width: number, order: number) => {
      const line = new Line2(new LineGeometry().setPositions([0, 0, 0, 1, 1, 1]), new LineMaterial({ color, linewidth: width, toneMapped: false, transparent: true, depthTest: false }));
      line.visible = false;
      line.frustumCulled = false;
      line.renderOrder = order;
      this.bolts.push(line);
      this.scene.add(line);
    };
    make('#1444c9', 13, 8);
    make('#ffffff', 5, 9);
    make('#1444c9', 6, 6);
    make('#ffffff', 2, 7);
  }

  /** A small photo studio: soft boxes for highlights and dark cards that give the glass its edges. */
  private makeRoom() {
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
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const map = pmrem.fromScene(room, 0.02).texture;
    pmrem.dispose();
    return map;
  }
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

function zigzag(a: THREE.Vector3, b: THREE.Vector3, depth: number, size: number): THREE.Vector3[] {
  let pts = [a.clone(), b.clone()];
  let amount = size;
  for (let d = 0; d < depth; d++) {
    const next: THREE.Vector3[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const mid = pts[i]!.clone().lerp(pts[i + 1]!, 0.5);
      mid.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.35, (Math.random() - 0.5) * 0.5).multiplyScalar(amount));
      next.push(pts[i]!, mid);
    }
    next.push(pts[pts.length - 1]!);
    pts = next;
    amount *= 0.55;
  }
  return pts;
}
