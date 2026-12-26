// Lets 64 dollars fall into the jar once, with a real physics engine, and writes down where each of them was.
// The page plays this recording, so no visitor has to load the engine (1.6 MB) before the first picture moves.
//   node scripts/record-dollars.mjs
import RAPIER from '@dimforge/rapier3d-compat';
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const COINS = 64;
const COIN = { r: 0.37, h: 0.095 };
const JAR = { r: 1.17, floor: 0.12 };
/** One picture for every two steps of the engine: 30 in a second. */
const EVERY = 2;
const PLACE = 800;
const TURN = 4095;

await RAPIER.init();
const world = new RAPIER.World({ x: 0, y: -11, z: 0 });
world.timestep = 1 / 60;
const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
world.createCollider(RAPIER.ColliderDesc.cuboid(2, 0.2, 2).setTranslation(0, JAR.floor - 0.2, 0).setFriction(0.5), fixed);
const sides = 28;
for (let i = 0; i < sides; i++) {
  const a = (i / sides) * Math.PI * 2;
  const half = Math.tan(Math.PI / sides) * (JAR.r + 0.2) + 0.02;
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(0.2, 4, half)
      .setTranslation(Math.cos(a) * (JAR.r + 0.2), 4, Math.sin(a) * (JAR.r + 0.2))
      .setRotation({ x: 0, y: Math.sin(-a / 2), z: 0, w: Math.cos(-a / 2) })
      .setFriction(0.15),
    fixed,
  );
}
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/** A turn from three angles, x first, then y, then z. */
const turned = (x, y, z) => {
  const [a, b, c, d, e, f] = [Math.cos(x / 2), Math.cos(y / 2), Math.cos(z / 2), Math.sin(x / 2), Math.sin(y / 2), Math.sin(z / 2)];
  return { x: d * b * c + a * e * f, y: a * e * c - d * b * f, z: a * b * f + d * e * c, w: a * b * c - d * e * f };
};
const coins = Array.from({ length: COINS }, (_, i) => {
  const turn = turned(rnd() * 3, rnd() * 3, rnd() * 3);
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation((rnd() - 0.5) * 0.9, 3.2 + i * 0.2, (rnd() - 0.5) * 0.7)
      .setRotation(turn)
      .setLinearDamping(0.12)
      .setAngularDamping(0.35)
      .setCcdEnabled(true),
  );
  world.createCollider(RAPIER.ColliderDesc.roundCylinder(COIN.h / 2 - 0.012, COIN.r - 0.012, 0.012).setFriction(0.42).setRestitution(0.12).setDensity(2), body);
  return body;
});

/** Where every dollar is right now: three numbers for its place and three for its turn. The fourth follows from them. */
const picture = () =>
  coins.flatMap((b) => {
    const p = b.translation();
    const q = b.rotation();
    const side = q.w < 0 ? -1 : 1;
    return [p.x * PLACE, p.y * PLACE, p.z * PLACE, q.x * side * TURN, q.y * side * TURN, q.z * side * TURN].map(Math.round);
  });
/** The pile goes on creeping for seconds, slower than anybody can see. A take ends before that, and the next one goes on from there. */
function take(seconds) {
  const pictures = [picture()];
  for (let i = 1; i <= seconds * 60; i++) {
    world.step();
    if (i % EVERY === 0) pictures.push(picture());
  }
  return pictures;
}
/** What a press on the jar does: every dollar jumps a little. */
const jump = () => {
  for (const b of coins) {
    b.applyImpulse({ x: (rnd() - 0.5) * 0.12, y: 0.16 + rnd() * 0.16, z: (rnd() - 0.5) * 0.12 }, true);
    b.applyTorqueImpulse({ x: (rnd() - 0.5) * 0.02, y: 0, z: (rnd() - 0.5) * 0.02 }, true);
  }
};
const takes = [take(3.2)];
for (let i = 0; i < 3; i++) {
  jump();
  takes.push(take(1.4));
}

// Each number is written as its difference to the picture before, low bytes first and high bytes after them: that packs well.
const head = Buffer.from(Uint16Array.from([COINS, takes.length, ...takes.map((t) => t.length)]).buffer);
const steps = takes.flatMap((t) => t[0].flatMap((_, n) => t.map((p, i) => (i === 0 ? p[n] : p[n] - t[i - 1][n]))));
const words = Uint16Array.from(steps, (s) => s & 0xffff);
const body = Buffer.concat([Buffer.from(Uint8Array.from(words, (w) => w & 0xff)), Buffer.from(Uint8Array.from(words, (w) => w >> 8))]);
const packed = gzipSync(Buffer.concat([head, body]), { level: 9 });
writeFileSync(new URL('../src/jar/dollars.bin', import.meta.url), packed);
console.log(`${takes.map((t) => `${((t.length - 1) / 30).toFixed(1)} s`).join(', ')}: ${(packed.length / 1024).toFixed(0)} KB, highest dollar at rest ${Math.max(...takes[0].at(-1).filter((_, i) => i % 6 === 1)) / PLACE}`);
