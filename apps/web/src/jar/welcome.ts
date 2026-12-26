import * as THREE from 'three';

import { clear, hasCard, makeCoins, makeHasp, makeJar, makeRoom, makeSun, Pace } from './build';
import type { Dollars } from './dollars';
import { clamp, Padlock, smooth } from './story';
import { drawFinger, drawFoil, drawLattice } from './textures';

/** Which door somebody is looking at. The band of the jar turns until it says the same. */
export type Door = 'finger' | 'try' | 'own';
const BAND: Record<Door, number> = { finger: 0, try: 1, own: 2 };
const WORDS = ['Your finger', 'Just a try', 'Your wallet'];
/** Where in their fall the dollars wait for somebody. */
const HELD = 0.52;
const INK = '#ffd21f';
const DONE = '#4fd18b';

export type Spots = { finger: { x: number; y: number }; second: { x: number; y: number }; dollars: { x: number; y: number } };
export type WelcomeOptions = { mark: HTMLImageElement; dollars: Dollars; still?: boolean; onPress: () => void; onSpots: (s: Spots) => void };

/**
 * The jar of somebody who has none yet. It stands open on the counter, and the dollars hang in the air above it. They fall
 * when they have really arrived, and the lock closes when the account is really there.
 */
export class WelcomeScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(27, 1, 0.1, 60);
  private jar: THREE.Group;
  private lid: THREE.Group;
  private foil: THREE.Mesh;
  private coins: THREE.InstancedMesh;
  private finger: Padlock;
  private second: Padlock;
  private print: CanvasRenderingContext2D;
  private hasps: THREE.Object3D[] = [];
  private raf = 0;
  private pace: Pace;
  private clock = 0;
  private last = 0;
  private lidY = 7;
  private band = 0;
  private filled = 0;
  private want = 0;
  private touching = false;
  private hovered = false;
  private falling = false;
  private shutAt = Infinity;
  /** When the finger's lock went shut. */
  private clickedAt = Infinity;
  private ink = INK;
  /** 1 while the dollars hang in the air, and 0 when they fall. */
  private float = 1;
  private pointer = { x: 0, y: 0 };
  private tilt = { x: 0, z: 0 };
  private resizer: ResizeObserver;

  constructor(private host: HTMLElement, canvas: HTMLCanvasElement, private options: WelcomeOptions) {
    if (!hasCard()) throw new Error('This computer has no graphics card, so the still picture stays.');
    const touch = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: options.still });
    this.pace = new Pace(this.renderer);
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, touch ? 1.5 : 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor('#ffd21f', 1);
    this.scene.environment = makeRoom(this.renderer);
    this.scene.add(...makeSun());

    // The counter is the white of the page below it, so the page itself is what the jar stands on.
    const top = new THREE.PlaneGeometry(60, 20);
    const counter = new THREE.Mesh(top, new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }));
    const shade = new THREE.Mesh(top, new THREE.ShadowMaterial({ color: '#17304a', opacity: 0.17 }));
    for (const m of [counter, shade]) {
      m.rotation.x = -Math.PI / 2;
      m.position.z = 7.6;
      this.scene.add(m);
    }
    shade.position.y = 0.002;
    shade.receiveShadow = true;

    const { jar, lid, foil, brass } = makeJar(drawFoil(WORDS));
    this.jar = jar;
    this.lid = lid;
    this.foil = foil;
    const sheet = document.createElement('canvas');
    sheet.width = 512;
    sheet.height = 512;
    this.print = sheet.getContext('2d')!;
    drawFinger(this.print, 0, INK);
    this.finger = new Padlock(sheet, brass);
    const gold = new THREE.MeshStandardMaterial({ color: '#e2b04a', metalness: 1, roughness: 0.3, envMapIntensity: 1.15 });
    this.second = new Padlock(drawLattice(), brass, gold);
    for (const [lock, x, size] of [[this.finger, -0.44, 1], [this.second, 0.56, 0.78]] as const) {
      const z = Math.sqrt(1.24 ** 2 - x * x);
      lock.group.position.set(x, 3.14, z);
      lock.group.rotation.y = Math.atan2(x, z) * 0.6;
      lock.group.scale.setScalar(size);
      const hasp = makeHasp(brass, x);
      this.hasps.push(hasp);
      this.lid.add(hasp);
      this.jar.add(lock.group);
    }
    this.coins = makeCoins(options.mark, options.dollars.count);
    this.jar.add(this.coins);
    this.scene.add(this.jar);

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    host.addEventListener('pointermove', this.onMove, { passive: true });
    host.addEventListener('pointerleave', this.onLeave);
    host.addEventListener('click', this.onClick);
    this.resize();
  }

  /** The graphics card prepares everything beside the page. Without this, the page stands still for a second when the first picture is drawn. */
  async ready() {
    await this.renderer.compileAsync(this.scene, this.camera);
  }

  start() {
    this.hold();
    if (this.options.still) {
      this.draw(0);
      return;
    }
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.resizer.disconnect();
    this.host.removeEventListener('pointermove', this.onMove);
    this.host.removeEventListener('pointerleave', this.onLeave);
    this.host.removeEventListener('click', this.onClick);
    clear(this.scene, this.renderer);
  }

  /** Back to the beginning: the dollars hang in the air, and the locks are open. */
  hold() {
    this.options.dollars.restart();
    this.options.dollars.play(HELD);
    this.falling = false;
    this.shutAt = Infinity;
    this.want = 0;
    this.touching = false;
  }
  /** A guest's test wallet has neither of the two locks, so its jar shows none. */
  bare(yes: boolean) {
    for (const o of [this.finger.group, this.second.group, ...this.hasps]) o.visible = !yes;
    if (yes) this.band = BAND.try;
    if (this.options.still) this.draw(0);
  }
  look(door: Door | null) {
    if (door) this.band = BAND[door];
    this.hovered = door === 'finger';
  }
  /** How many of the six ridges are done, and whether the device is asking for the finger right now. */
  progress(filled: number, touching: boolean) {
    this.want = filled;
    this.touching = touching;
    if (this.options.still) this.draw(0);
  }
  drop() {
    this.falling = true;
    if (!this.options.still) return;
    this.options.dollars.settle();
    this.draw(0);
  }
  /** The account is there. Its own address goes on the band. */
  shut(words: string) {
    const map = (this.foil.material as THREE.MeshStandardMaterial).map!;
    map.image = drawFoil([words, words, words]);
    map.needsUpdate = true;
    this.drop();
    this.want = 6;
    this.touching = false;
    if (this.shutAt === Infinity) this.shutAt = this.clock;
    if (this.options.still) this.draw(0);
  }

  private onMove = (e: PointerEvent) => {
    const r = this.host.getBoundingClientRect();
    this.pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    this.pointer.y = ((e.clientY - r.top) / r.height) * 2 - 1;
    this.host.style.cursor = this.onLock() ? 'pointer' : '';
  };
  private onLeave = () => {
    this.pointer.x = 0;
    this.pointer.y = 0;
  };
  private onLock() {
    const { x, y } = this.spot(this.finger.group.position.clone().add(new THREE.Vector3(0, -0.36, 0)));
    const r = this.host.getBoundingClientRect();
    return Math.hypot(((this.pointer.x + 1) / 2) * r.width - x, ((this.pointer.y + 1) / 2) * r.height - y) < r.height * 0.085;
  }
  private onClick = (e: MouseEvent) => {
    this.onMove(e as PointerEvent);
    if (this.onLock()) this.options.onPress();
  };

  private spot(p: THREE.Vector3) {
    const v = this.jar.localToWorld(p).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.host.clientWidth, y: ((1 - v.y) / 2) * this.host.clientHeight };
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.position.set(0, 3.3, 11.6);
    this.camera.lookAt(0, 2.16, 0);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.jar.updateWorldMatrix(true, true);
    this.options.onSpots({ finger: this.spot(new THREE.Vector3(-0.98, 2.8, 1)), second: this.spot(new THREE.Vector3(0.98, 2.86, 1)), dollars: this.spot(new THREE.Vector3(-0.8, 4.22, 0)) });
    if (this.options.still) this.draw(0);
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const passed = Math.max(0, now - this.last) / 1000;
    this.last = now;
    if (document.hidden) return;
    if (passed < 1 && !this.pace.keeps(passed)) {
      // From here on it is drawn only when something has really happened.
      cancelAnimationFrame(this.raf);
      this.options.still = true;
      this.draw(0);
      return;
    }
    this.draw(Math.min(0.05, passed));
  };

  private draw(dt: number) {
    const { dollars, still } = this.options;
    this.clock += dt;
    const ease = 1 - Math.exp(-dt * 5);
    this.tilt.z += (-this.pointer.x * 0.05 - this.tilt.z) * ease;
    this.tilt.x += (this.pointer.y * 0.03 - this.tilt.x) * ease;
    this.jar.rotation.set(this.tilt.x, 0, this.tilt.z);
    if (this.falling) dollars.play(dt);
    this.placeCoins();

    // The shortest way round to the word of the door that somebody looks at.
    const to = -((this.band + 0.5) / 3) * Math.PI * 2;
    const turn = ((((to - this.foil.rotation.y) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    this.foil.rotation.y += still ? turn : turn * (1 - Math.exp(-dt * 6));

    const since = this.clock - this.shutAt;
    const closing = still ? this.shutAt !== Infinity : since > 0 && dollars.top < 2.7;
    this.lidY = closing ? (still ? 0 : this.lidY * Math.exp(-dt * 7)) : 7;
    this.lid.position.y = this.lidY;
    const shut = closing ? smooth((0.6 - this.lidY) / 0.6) : 0;
    if (shut > 0.98 && this.clickedAt === Infinity) this.clickedAt = this.clock;
    if (shut === 0) this.clickedAt = Infinity;
    const click = this.clock - this.clickedAt;
    const swing = click > 0 ? Math.sin(click * 11) * 0.1 * Math.exp(-click * 2.6) : 0;
    this.finger.pose(1 - shut, -this.tilt.z + swing, clamp(click / 0.75));
    // The second lock is only shown here. It closes on the day its owner asks for it.
    this.second.pose(1, -this.tilt.z + Math.sin(this.clock * 1.4) * 0.02, 0);

    const before = this.filled;
    const wave = this.hovered && this.want === 0 ? 1 + ((this.clock * 5) % 6) : this.touching ? 1 + ((this.clock * 6) % 6) : this.want;
    this.filled = still ? this.want : Math.floor(wave);
    const ink = click > 0 && Number.isFinite(click) ? DONE : INK;
    if (before !== this.filled || ink !== this.ink || still) {
      drawFinger(this.print, this.filled, (this.ink = ink));
      this.finger.face.needsUpdate = true;
    }
    this.renderer.render(this.scene, this.camera);
  }

  private placeCoins() {
    this.float += ((this.falling ? 0 : 1) - this.float) * 0.12;
    const drift = this.options.still ? 0 : this.float;
    for (let i = 0; i < this.options.dollars.count; i++) {
      this.options.dollars.read(i, spot, facing);
      if (drift > 0.01) {
        const t = this.clock * (0.7 + (i % 5) * 0.09) + i * 1.7;
        spot.y += (Math.sin(t) * 0.07 + 0.1) * drift;
        spot.x += Math.cos(t * 0.8) * 0.05 * drift;
        facing.multiply(lean.setFromEuler(angle.set(Math.sin(t * 0.9) * 0.16 * drift, 0, Math.cos(t * 0.7) * 0.16 * drift)));
      }
      this.coins.setMatrixAt(i, place.compose(spot, facing, one));
    }
    this.coins.instanceMatrix.needsUpdate = true;
  }
}
const spot = new THREE.Vector3();
const facing = new THREE.Quaternion();
const lean = new THREE.Quaternion();
const angle = new THREE.Euler();
const place = new THREE.Matrix4();
const one = new THREE.Vector3(1, 1, 1);
