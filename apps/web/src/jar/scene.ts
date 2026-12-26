import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

import { clear, hasCard, makeCoins, makeHasp, makeJar, makeRoom, makeSun, Pace } from './build';
import type { Dollars } from './dollars';
import { type Beat, beatAt, Padlock, Paying, Slip, WHEN } from './story';
import { drawFoil, drawScreen, drawSeal, type ScreenState } from './textures';

export type SceneOptions = {
  ground: string;
  code: boolean[][];
  price: string;
  mark: HTMLImageElement;
  /** Stellar's sign for the lock, and bitcoin's for the receipt. */
  sign: HTMLImageElement;
  bitcoin: HTMLImageElement;
  dollars: Dollars;
  still?: boolean;
  onBeat?: (beat: Beat) => void;
};

const NECK = 2.7;
const LID_AWAY = 7;
const LID_UP = 0.84;
const spot = new THREE.Vector3();
const facing = new THREE.Quaternion();

/** The jar, its dollars and the shop's card machine. Plain three.js, so it stays small. */
export class JarScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(27, 1, 0.1, 60);
  private stage = new THREE.Group();
  private jar: THREE.Group;
  private lid: THREE.Group;
  private coins: THREE.InstancedMesh;
  private screen: THREE.CanvasTexture;
  private screenCtx: CanvasRenderingContext2D;
  private bolts: Line2[] = [];
  private flash = new THREE.PointLight('#ffffff', 0, 9, 1.6);
  private knob = new THREE.Vector3();
  private target = new THREE.Vector3();
  private pointer = { x: 0, y: 0 };
  private tilt = { x: 0, z: 0 };
  private raf = 0;
  private pace: Pace;
  private clock = 0;
  private last = 0;
  private boltUntil = -1;
  /** When the lock clicked for this payment. Before the first one there is no story yet. */
  private began = Infinity;
  private beat: Beat | null = null;
  private paid = false;
  private lock: Padlock;
  private slip: Slip;
  private paying = new Paying();
  /** The lid waits out of sight until every dollar is inside. */
  private lidY = LID_AWAY;
  private closing = false;
  private visible = true;
  /** Something is to be seen that the last picture does not show yet. */
  private stale = true;
  private resizer: ResizeObserver;
  private watcher: IntersectionObserver;

  constructor(private host: HTMLElement, canvas: HTMLCanvasElement, private options: SceneOptions) {
    if (!hasCard()) throw new Error('This computer has no graphics card, so the still picture stays.');
    const touch = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: options.still });
    this.pace = new Pace(this.renderer);
    // Asking for errors waits for the graphics card, and there is nobody here to read them.
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, touch ? 1.5 : 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor(options.ground, 1);
    this.scene.environment = makeRoom(this.renderer);
    this.scene.add(this.stage);

    this.scene.add(...makeSun(), this.flash);
    this.flash.position.set(1.2, 3.6, 1.4);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ color: '#5a3b00', opacity: 0.26 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    const { jar, lid, foil, brass } = makeJar(drawFoil(['Leyden', 'Leyden', 'Leyden']));
    foil.rotation.y = -0.78;
    this.jar = jar;
    this.lid = lid;
    this.lid.add(makeHasp(brass));
    this.lock = new Padlock(drawSeal(options.sign), brass);
    this.lock.group.position.set(0, 3.14, 1.24);
    this.coins = makeCoins(options.mark, options.dollars.count);
    this.jar.add(this.lock.group, this.coins);
    this.jar.position.set(-0.75, 0.03, 0);
    this.stage.add(floor, this.jar);
    const shop = this.addMachine();
    this.screen = shop.texture;
    this.screenCtx = shop.ctx;
    this.slip = new Slip(shop.group, this.lock.group, options.bitcoin);
    this.scene.add(this.slip.mesh);
    this.addBolt();

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    // Several reports can come at once, and only the last one says how it is now.
    this.watcher = new IntersectionObserver((reports) => {
      this.visible = reports.at(-1)?.isIntersecting ?? true;
      this.stale = true;
    });
    this.watcher.observe(host);
    host.addEventListener('pointermove', this.onMove, { passive: true });
    host.addEventListener('pointerleave', this.onLeave);
    host.addEventListener('pointerdown', this.onPress);
    this.resize();
  }

  /** The graphics card prepares everything beside the page. Without this, the page stands still for a second when the first picture is drawn. */
  async ready() {
    await this.renderer.compileAsync(this.scene, this.camera);
  }

  start() {
    this.options.dollars.restart();
    if (this.options.still) {
      this.rest();
      return;
    }
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  /** One picture that says enough: the dollars in the jar, under their lock. */
  private rest() {
    cancelAnimationFrame(this.raf);
    this.options.still = true;
    this.options.dollars.settle();
    this.began = Infinity;
    this.lidY = 0;
    this.lid.position.y = 0;
    for (const line of this.bolts) line.visible = false;
    this.slip.mesh.visible = false;
    this.placeCoins();
    this.lock.show(WHEN.end + 9, 0);
    this.setScreen('code');
    this.options.onBeat?.(0);
    this.renderer.render(this.scene, this.camera);
  }

  /** Sends one spark from the jar to the shop. The page calls it when somebody presses the button. */
  strike() {
    if (this.closing && this.clock - this.began < WHEN.spark) this.began = this.clock - WHEN.spark;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.resizer.disconnect();
    this.watcher.disconnect();
    this.host.removeEventListener('pointermove', this.onMove);
    this.host.removeEventListener('pointerleave', this.onLeave);
    this.host.removeEventListener('pointerdown', this.onPress);
    clear(this.scene, this.renderer);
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
    // The dollars jump once they lie in the jar. Before that they are still falling.
    if (!this.closing) return;
    this.options.dollars.jump();
    this.strike();
  };

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Beside the words it reaches up behind the menu, so in a low window the jar steps back until its knob is below that.
    // Under the words, on a phone, it only has to fit.
    const beside = w < h ? 15.4 : Math.max(12.4, 10.5 / (1 - 184 / Math.max(h, 420)));
    const under = Math.max(11.9, (10.9 * h) / w);
    this.camera.position.set(1.4, 3.7, this.host.offsetTop > 100 ? under : beside);
    this.camera.lookAt(0.62, 2.02, 0);
    this.camera.updateProjectionMatrix();
    for (const b of this.bolts) (b.material as LineMaterial).resolution.set(w, h);
    this.stale = true;
    if (this.options.still) this.renderer.render(this.scene, this.camera);
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    // The first tick can carry a time from just before the start.
    const passed = Math.max(0, now - this.last) / 1000;
    const dt = Math.min(0.05, passed);
    this.last = now;
    if (!this.visible || document.hidden) return;
    if (passed < 1 && !this.pace.keeps(passed)) {
      this.rest();
      return;
    }
    this.clock += dt;
    const ease = 1 - Math.exp(-dt * 5);
    const lean = { x: this.pointer.y * 0.05 - this.tilt.x, z: -this.pointer.x * 0.07 - this.tilt.z };
    const leans = Math.abs(lean.x) + Math.abs(lean.z) > 1e-4;
    this.tilt.x += lean.x * ease;
    this.tilt.z += lean.z * ease;
    this.jar.rotation.set(this.tilt.x, 0, this.tilt.z);
    this.stage.rotation.y = this.pointer.x * 0.05;
    const { dollars } = this.options;
    const moves = !dollars.rests;
    if (moves || leans) {
      dollars.play(dt);
      this.placeCoins();
    }
    if (!this.closing && this.clock > 1.2 && dollars.top < NECK) {
      this.closing = true;
      this.began = this.clock + 0.55;
      this.paying.pick(this.heights());
    }
    let u = this.clock - this.began;
    if (u >= WHEN.end + WHEN.spark) {
      // The next payment begins with the click that ended this one.
      this.began += WHEN.end;
      u -= WHEN.end;
      this.paying.pick(this.heights());
    }
    const lift = this.closing ? (u > WHEN.open + 0.15 && u < WHEN.shut ? LID_UP : 0) : LID_AWAY;
    const lifts = Math.abs(lift - this.lidY) > 1e-3;
    this.lidY = lifts ? lift + (this.lidY - lift) * Math.exp(-dt * 7) : lift;
    this.lid.position.y = this.lidY;
    const tells = u > WHEN.print && u < WHEN.end + 1.2;
    if (tells && !(moves || leans)) this.placeCoins();
    this.lock.show(this.closing ? u : -9, -this.tilt.z);
    this.slip.show(u);
    this.tell(u);
    const sparks = this.updateBolt();
    // Between two sparks nothing moves, and then the graphics card rests as well.
    if (!(moves || leans || lifts || tells || sparks || this.stale)) return;
    this.stale = false;
    this.renderer.render(this.scene, this.camera);
  };

  private heights() {
    return Array.from({ length: this.options.dollars.count }, (_, i) => {
      this.options.dollars.read(i, spot, facing);
      return spot.y;
    });
  }

  /** The words beside the picture follow it. */
  private tell(u: number) {
    if (!this.closing) return;
    const beat = beatAt(Math.max(0, u));
    if (beat !== this.beat) this.options.onBeat?.((this.beat = beat));
    const paid = u >= WHEN.paid && u < WHEN.next;
    if (paid !== this.paid) this.setScreen((this.paid = paid) ? 'paid' : 'code');
    if (u >= WHEN.spark && u < WHEN.paid && this.boltUntil < this.clock) this.boltUntil = this.clock + 0.62;
  }

  private placeCoins() {
    const m = new THREE.Matrix4();
    const one = new THREE.Vector3(1, 1, 1);
    const u = this.clock - this.began;
    for (let i = 0; i < this.options.dollars.count; i++) {
      this.options.dollars.read(i, spot, facing);
      // When the jar leans, the pile slides after it: the higher a dollar lies, the further.
      spot.x -= Math.sin(this.tilt.z) * spot.y * 0.3;
      spot.z += Math.sin(this.tilt.x) * spot.y * 0.3;
      this.paying.place(i, u, spot, facing);
      this.coins.setMatrixAt(i, m.compose(spot, facing, one));
    }
    this.coins.instanceMatrix.needsUpdate = true;
  }

  /** Whether the spark or its light is still to be seen. */
  private updateBolt(): boolean {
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
      return true;
    }
    for (const line of this.bolts) line.visible = false;
    const glows = this.flash.intensity > 0.01;
    this.flash.intensity = glows ? this.flash.intensity * 0.8 : 0;
    return glows;
  }

  private setScreen(state: ScreenState) {
    drawScreen(this.screenCtx, state, this.options.code, this.options.price);
    this.screen.needsUpdate = true;
    this.stale = true;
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
    return { texture, ctx, group: g };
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
