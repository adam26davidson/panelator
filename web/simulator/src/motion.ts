// The content, the scroll and the fade of docs/widget-abi.md "The content, the scroll and the fade". Position and
// level are functions of the tick; the 64-bit intermediates are BigInt.

export const MAX_SPEED = 4096;

interface Axis {
  v: number;
  /** The position at tick `t0`, under the speed before `v`. */
  p: number;
  t0: number;
}

const mod = (a: bigint, c: number): number => Number(((a % BigInt(c)) + BigInt(c)) % BigInt(c));

export class Motion {
  #x: Axis = { v: 0, p: 0, t0: 0 };
  #y: Axis = { v: 0, p: 0, t0: 0 };
  #from = 255;
  #to = 255;
  #ticks = 0;
  #t0 = 0;
  #last: { level: number; ticks: number } | undefined;

  /** The content is replaced: position (0, 0), speed (0, 0), the level stays. */
  reset(): void {
    this.#x = { v: 0, p: 0, t0: 0 };
    this.#y = { v: 0, p: 0, t0: 0 };
  }

  #at(a: Axis, c: number, t: number): number {
    const n = (BigInt(Math.abs(a.v)) * BigInt(t - a.t0)) / 60n;
    return mod(BigInt(a.p) + BigInt(Math.sign(a.v)) * n, c);
  }

  /** The content's position at tick `t`, the content being `cw` by `ch`. */
  position(t: number, cw: number, ch: number): { x: number; y: number } {
    return { x: this.#at(this.#x, cw, t), y: this.#at(this.#y, ch, t) };
  }

  scroll(vx: number, vy: number, t: number, cw: number, ch: number): void {
    const set = (a: Axis, v: number, c: number): Axis => {
      const clamped = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, v));
      return clamped === a.v ? a : { v: clamped, p: this.#at(a, c, t), t0: t };
    };
    this.#x = set(this.#x, vx, cw);
    this.#y = set(this.#y, vy, ch);
  }

  level(t: number): number {
    const k = t - this.#t0;
    if (this.#ticks <= 0 || k >= this.#ticks) return this.#to;
    return this.#from + Math.trunc(((this.#to - this.#from) * k) / this.#ticks);
  }

  fade(level: number, ticks: number, t: number): void {
    const to = Math.max(0, Math.min(255, level));
    if (this.#last && this.#last.level === to && this.#last.ticks === ticks) return;
    this.#last = { level: to, ticks };
    this.#from = this.level(t);
    this.#to = to;
    this.#ticks = ticks;
    this.#t0 = t;
  }
}
