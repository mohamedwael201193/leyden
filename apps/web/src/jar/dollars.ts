import recording from './dollars.bin?url';

/** The numbers that scripts/record-dollars.mjs has written with. */
const PER_SECOND = 30;
const PLACE = 800;
const TURN = 4095;
const EACH = 6;

const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * How 64 dollars fall into the jar and jump in it. A real physics engine has worked it out once, on our computer, and this
 * plays it. The engine itself is thirty times as large, and nobody has to wait for it.
 */
export class Dollars {
  readonly count: number;
  /** The first take is the fall, and the others are jumps. Every take goes on where the one before it has ended. */
  private takes: { pictures: number; from: number }[] = [];
  private numbers: Int16Array;
  private take = 0;
  private time = 0;
  /** Where the dollars were when this take began, so that a new one never makes them leap. */
  private before: Float32Array | null = null;
  private now: Float32Array;

  constructor(bytes: ArrayBuffer) {
    const head = new Uint16Array(bytes, 0, 2);
    this.count = head[0]!;
    const lengths = new Uint16Array(bytes, 4, head[1]!);
    const words = lengths.reduce((n, l) => n + l, 0) * this.count * EACH;
    const body = new Uint8Array(bytes, 4 + lengths.byteLength);
    if (body.length !== words * 2) throw new Error('This is not the whole recording.');
    this.numbers = new Int16Array(words);
    let at = 0;
    for (const pictures of lengths) {
      this.takes.push({ pictures, from: at });
      // The file holds what changes from one picture to the next.
      for (let n = 0; n < this.count * EACH; n++) {
        let sum = 0;
        for (let i = 0; i < pictures; i++, at++) {
          sum = (sum + (body[at]! | (body[at + words]! << 8))) & 0xffff;
          this.numbers[at] = sum;
        }
      }
    }
    this.now = new Float32Array(this.count * 7);
    this.look();
  }

  static async load(): Promise<Dollars> {
    const { body } = await fetch(recording);
    if (!body) throw new Error('The recording did not arrive.');
    return new Dollars(await new Response(body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }

  private get length() {
    return (this.takes[this.take]!.pictures - 1) / PER_SECOND;
  }
  /** Whether anything moves. */
  get rests() {
    return this.time >= this.length;
  }
  /** The height of the highest dollar. */
  get top() {
    let y = 0;
    for (let i = 0; i < this.count; i++) y = Math.max(y, this.now[i * 7 + 1]!);
    return y;
  }

  play(seconds: number) {
    if (this.rests) return;
    this.time = Math.min(this.length, this.time + Math.max(0, seconds));
    this.look();
  }
  /** Up again, before the fall. */
  restart() {
    this.take = 0;
    this.time = 0;
    this.before = null;
    this.look();
  }
  /** To the end of the fall, at once. */
  settle() {
    this.play(this.length);
  }
  jump() {
    this.before = this.now.slice();
    this.take = (this.take % (this.takes.length - 1)) + 1;
    this.time = 0;
  }

  /** Where one dollar is, and how it is turned. */
  read(i: number, place: { x: number; y: number; z: number }, turn: { set(x: number, y: number, z: number, w: number): unknown }) {
    const o = i * 7;
    [place.x, place.y, place.z] = [this.now[o]!, this.now[o + 1]!, this.now[o + 2]!];
    turn.set(this.now[o + 3]!, this.now[o + 4]!, this.now[o + 5]!, this.now[o + 6]!);
  }

  private look() {
    const { pictures, from } = this.takes[this.take]!;
    const at = Math.min(this.time * PER_SECOND, pictures - 1);
    const i = Math.min(Math.floor(at), pictures - 2);
    const part = at - i;
    const own = this.before ? smooth(Math.min(1, this.time / 0.3)) : 1;
    const raw = (coin: number, k: number, picture: number) => this.numbers[from + (coin * EACH + k) * pictures + picture]!;
    const turn = (coin: number, picture: number): number[] => {
      const [x, y, z] = [3, 4, 5].map((k) => raw(coin, k, picture) / TURN) as [number, number, number];
      return [x, y, z, Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z))];
    };
    for (let c = 0; c < this.count; c++) {
      const o = c * 7;
      const place = [0, 1, 2].map((k) => (raw(c, k, i) * (1 - part) + raw(c, k, i + 1) * part) / PLACE);
      let q = between(turn(c, i), turn(c, i + 1), part);
      if (this.before && own < 1) {
        const was = this.before.subarray(o, o + 7);
        for (let k = 0; k < 3; k++) place[k] = was[k]! * (1 - own) + place[k]! * own;
        q = between([...was.subarray(3)], q, own);
      }
      this.now.set(place, o);
      this.now.set(q, o + 3);
    }
  }
}

/** The turn between two turns. They are near each other, so a straight line is good enough. */
function between(a: number[], b: number[], t: number): number[] {
  const side = a.reduce((n, x, k) => n + x * b[k]!, 0) < 0 ? -1 : 1;
  const q = a.map((x, k) => x * (1 - t) + b[k]! * side * t);
  const long = Math.hypot(...q) || 1;
  return q.map((x) => x / long);
}
