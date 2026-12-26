import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

import { drawReceipt } from './textures';

/** One payment on the first screen, in seconds after the lock has clicked. */
export const WHEN = { spark: 1.5, paid: 2, print: 2.5, printed: 3.35, fly: 3.6, open: 4.7, leave: 5.15, next: 6.9, shut: 8.15, end: 8.8 } as const;
/** What the picture is saying: the dollars wait, the shop has been paid, its receipt opens the jar. */
export type Beat = 0 | 1 | 2;
export const beatAt = (u: number): Beat => (u < WHEN.paid ? 0 : u < WHEN.fly ? 1 : u < WHEN.next ? 2 : 0);

export const clamp = (t: number) => Math.min(1, Math.max(0, t));
export const smooth = (t: number) => clamp(t) ** 2 * (3 - 2 * clamp(t));
const part = (u: number, from: number, to: number) => clamp((u - from) / (to - from));

/** The lock on the neck of the jar. The contract is on Stellar, and so the lock carries its sign. */
export class Padlock {
  readonly group = new THREE.Group();
  private body = new THREE.Group();
  private bow = new THREE.Group();
  private ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;

  /** What is on its face. A picture that changes says so with `needsUpdate`. */
  readonly face: THREE.CanvasTexture;

  constructor(face: HTMLCanvasElement, brass: THREE.Material, metal?: THREE.Material) {
    const ink = new THREE.MeshPhysicalMaterial({ color: '#17202b', roughness: 0.36, clearcoat: 0.6, clearcoatRoughness: 0.25 });
    const steel = new THREE.MeshStandardMaterial({ color: '#dfe5ea', metalness: 1, roughness: 0.22, envMapIntensity: 1.2 });
    const block = new THREE.Mesh(new RoundedBoxGeometry(0.86, 0.72, 0.24, 6, 0.11), metal ?? ink);
    block.position.y = -0.36;
    const map = (this.face = new THREE.CanvasTexture(face));
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const seal = new THREE.Mesh(new THREE.CircleGeometry(0.285, 48), new THREE.MeshBasicMaterial({ map, toneMapped: false }));
    seal.position.set(0, -0.36, 0.1215);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.292, 0.016, 10, 64), brass);
    rim.position.copy(seal.position);
    this.body.add(block, seal, rim);
    const line = new THREE.CurvePath<THREE.Vector3>();
    const r = 0.23;
    line.add(new THREE.LineCurve3(new THREE.Vector3(-r, -0.12, 0), new THREE.Vector3(-r, 0.17, 0)));
    line.add(new THREE.CubicBezierCurve3(new THREE.Vector3(-r, 0.17, 0), new THREE.Vector3(-r, 0.48, 0), new THREE.Vector3(r, 0.48, 0), new THREE.Vector3(r, 0.17, 0)));
    line.add(new THREE.LineCurve3(new THREE.Vector3(r, 0.17, 0), new THREE.Vector3(r, 0.02, 0)));
    const arch = new THREE.Mesh(new THREE.TubeGeometry(line as unknown as THREE.Curve<THREE.Vector3>, 64, 0.052, 14), steel);
    // It turns around its left leg, the one that stays in the lock.
    arch.position.x = r;
    this.bow.position.x = -r;
    this.bow.add(arch);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.46, 64), new THREE.MeshBasicMaterial({ color: '#0f8a4c', transparent: true, opacity: 0, toneMapped: false, depthWrite: false }));
    this.ring.position.set(0, -0.36, 0.2);
    this.ring.renderOrder = 6;
    this.group.add(this.body, this.bow, this.ring);
    this.group.traverse((o) => {
      if (o !== this.ring && o !== seal) o.castShadow = true;
    });
  }

  /** `u` is the time in the payment, and `lean` keeps the lock hanging straight while the jar tilts. */
  show(u: number, lean: number) {
    const open = u < WHEN.shut ? smooth(part(u, WHEN.open, WHEN.open + 0.22)) : 1 - smooth(part(u, WHEN.shut + 0.35, WHEN.end - 0.1));
    const since = u >= WHEN.end - 0.1 ? u - WHEN.end + 0.1 : u >= WHEN.open ? u - WHEN.open : u + 0.1;
    this.pose(open, lean + Math.sin(since * 11) * 0.1 * Math.exp(-since * 2.6), part(u, WHEN.open, WHEN.open + 0.75));
  }

  /** How far it is open, how it hangs, and how far the green ring has run. */
  pose(open: number, hang: number, pulse: number) {
    this.bow.position.y = open * 0.17;
    this.bow.rotation.y = -open * 0.75;
    this.group.rotation.z = hang;
    this.ring.scale.setScalar(1 + pulse * 1.5);
    this.ring.material.opacity = pulse > 0 && pulse < 1 ? (1 - pulse) * 0.9 : 0;
  }
}

const PAPER = { w: 0.92, h: 1.34 };

/** The slip that the shop's machine prints. It is the only key to the lock, so it goes there. */
export class Slip {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private from = new THREE.Vector3();
  private to = new THREE.Vector3();
  private turn = new THREE.Quaternion();
  private front = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.05, 0.12, -0.22));

  constructor(private machine: THREE.Object3D, private lock: THREE.Object3D, coin: CanvasImageSource) {
    const shape = new THREE.PlaneGeometry(PAPER.w, PAPER.h, 1, 14);
    // Paper from a roll keeps a little of its curl.
    const at = shape.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < at.count; i++) at.setZ(i, -(((at.getY(i) + PAPER.h / 2) / PAPER.h) ** 2) * 0.16);
    shape.computeVertexNormals();
    const map = new THREE.CanvasTexture(drawReceipt(coin));
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    this.mesh = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ map, roughness: 0.85, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: 0.18, emissiveMap: map }));
    this.mesh.castShadow = true;
    this.mesh.visible = false;
  }

  show(u: number) {
    this.mesh.visible = u >= WHEN.print && u < WHEN.open + 0.08;
    if (!this.mesh.visible) return;
    // A printer moves the paper line by line.
    const lines = part(u, WHEN.print, WHEN.printed) * 9;
    const out = Math.min(1, (Math.floor(lines) + smooth(lines % 1)) / 9);
    const t = smooth(part(u, WHEN.fly, WHEN.open));
    this.machine.localToWorld(this.from.set(0, 1.28 - PAPER.h / 2 + out * PAPER.h * 0.97, 0.05));
    this.lock.localToWorld(this.to.set(0, -0.36, 0.52));
    const high = Math.sin(Math.PI * t);
    this.mesh.position.lerpVectors(this.from, this.to, t);
    this.mesh.position.y += high * 0.62;
    // In front of the glass and the lid, all the way.
    this.mesh.position.z += high * 1.75;
    this.machine.getWorldQuaternion(this.turn);
    this.mesh.quaternion.slerpQuaternions(this.turn, this.front, clamp(t * 1.6));
    this.mesh.scale.setScalar(1 - 0.84 * t ** 3);
  }
}

/** Four of the dollars pay for this coffee. They leave through the neck, and four others come for the next one. */
export class Paying {
  private who: number[] = [];

  /** The ones on top are the ones that can leave. */
  pick(heights: number[]) {
    this.who = heights.map((y, i) => [y, i] as const).sort((a, b) => b[0] - a[0]).slice(0, 4).map(([, i]) => i);
  }

  /** Moves one dollar out of its place in the pile, or back into it. Everybody else stays. */
  place(i: number, u: number, at: THREE.Vector3, turn: THREE.Quaternion) {
    const n = this.who.indexOf(i);
    if (n < 0) return;
    const side = n * 1.7 + 0.5;
    const [nx, nz] = [Math.cos(side) * 0.46, Math.sin(side) * 0.4];
    if (u < WHEN.next + n * 0.11) {
      const t = part(u, WHEN.leave + n * 0.14, WHEN.leave + n * 0.14 + 1.25);
      if (t === 0) return;
      // Flat between the rim and the lid, and then away over the shop's machine.
      const up = smooth(t / 0.5);
      const away = part(t, 0.44, 1) ** 1.6;
      const free = smooth((away - 0.12) / 0.4);
      at.set(at.x + (nx - at.x) * up + away * 6.6, at.y + (3.62 - at.y) * up + free * 1.15 - away * away * 0.5, at.z + (nz - at.z) * up + away * 0.5);
      turn.slerp(flat, up).multiply(spin.setFromEuler(angle.set(free * (2.4 + n * 0.5), 0, 0)));
      return;
    }
    const t = part(u, WHEN.next + n * 0.11, WHEN.next + n * 0.11 + 0.85);
    if (t === 1) return;
    const near = smooth((t - 0.45) / 0.55);
    // Back the same way: in from the side, and down through the neck.
    const inside = smooth(t / 0.42);
    at.set(nx - (1 - inside) * 3.4 + (at.x - nx) * near, t < 0.42 ? 3.66 + (1 - inside) * 0.9 : 3.66 + (at.y - 3.66) * part(t, 0.42, 1) ** 2, nz + (at.z - nz) * near);
    turn.slerpQuaternions(flat, turn.clone(), smooth((t - 0.55) / 0.45));
  }
}
const spin = new THREE.Quaternion();
const flat = new THREE.Quaternion();
const angle = new THREE.Euler();
