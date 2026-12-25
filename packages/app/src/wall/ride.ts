// How the zoom moves along its way, from 0 on the wall to 1 in the grid: under a hand it follows the
// hand, and let go of it goes on to one end as a spring that keeps the hand's speed. One frame at a
// time, on whatever clock it is given.

/** Critically damped: it neither swings over nor creeps in. About half a second for the whole way. */
const STIFFNESS = 150;
const DAMPING = 2 * Math.sqrt(STIFFNESS);
/** How soon it is where the hand is, in seconds: a wheel's steps become one movement. */
const FOLLOWS = 0.028;
/** Here is there: less than half a point of the largest card. */
const NEAR = 0.0006;

export type End = 0 | 1;

export interface Frames {
  next(step: (ms: number) => void): number;
  cancel(id: number): void;
}

const screen: Frames = {
  next: (step) => requestAnimationFrame(step),
  cancel: (id) => cancelAnimationFrame(id),
};

export class Ride {
  /** Where it stands, and how fast it goes, in ways a second. */
  p: number;
  speed = 0;
  private hand: number | null = null;
  private end: End;
  private last = 0;
  /** What the frame before took, in seconds. */
  private took = 0;
  private frame = 0;

  constructor(
    from: End,
    private readonly stand: (p: number) => void,
    private readonly arrived: (end: End) => void,
    private readonly frames: Frames = screen,
  ) {
    this.p = from;
    this.end = from;
  }

  get moving(): boolean {
    return this.frame !== 0;
  }

  /** Follows a hand that has brought it to `p`. */
  follow(p: number): void {
    this.hand = p;
    this.start();
  }

  /** Goes to an end by itself, with the speed it has. */
  goTo(end: End): void {
    this.hand = null;
    this.end = end;
    this.start();
  }

  stop(): void {
    if (this.frame) this.frames.cancel(this.frame);
    this.frame = 0;
  }

  private start(): void {
    if (this.frame) return;
    this.last = 0;
    this.took = 0;
    this.frame = this.frames.next(this.step);
  }

  private step = (now: number): void => {
    // One frame that comes late moves it by one that did not, so it does not jump. Where all of them
    // are late it goes by the clock, or a slow Mac would show it in slow motion.
    const took = this.last ? Math.max(0.001, (now - this.last) / 1000) : 1 / 60;
    const dt = Math.min(took, Math.max(0.034, this.took));
    this.last = now;
    this.took = took;
    const was = this.p;
    if (this.hand !== null) {
      this.p += (this.hand - this.p) * (1 - Math.exp(-dt / FOLLOWS));
      this.speed = (this.p - was) / dt;
    } else {
      // In small steps, so that a slow screen goes the same way.
      for (let left = dt; left > 1e-6; ) {
        const h = Math.min(left, 1 / 240);
        this.speed += (STIFFNESS * (this.end - this.p) - DAMPING * this.speed) * h;
        this.p += this.speed * h;
        left -= h;
      }
      this.p = Math.min(1, Math.max(0, this.p));
      if (Math.abs(this.end - this.p) < NEAR) {
        [this.p, this.speed, this.frame] = [this.end, 0, 0];
        this.stand(this.p);
        this.arrived(this.end);
        return;
      }
    }
    this.stand(this.p);
    // A hand that rests asks for no frames.
    const rests = this.hand !== null && Math.abs(this.hand - this.p) < NEAR;
    this.frame = rests ? 0 : this.frames.next(this.step);
  };
}
