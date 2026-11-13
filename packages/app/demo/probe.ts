// In-page frame probe for the demo: rAF intervals plus the grid's own commit
// time per frame, and scripted scenarios driven by the frame-probe script and
// the Playwright tests. performance.now() is only sub-millisecond when the page
// is cross-origin isolated (the demo server sends COOP and COEP).

export interface FrameStats {
  frames: number;
  p50: number;
  p95: number;
  p99: number;
  worst: number;
  /** Frames longer than 1.5x the median interval. */
  dropped: number;
  work: { p50: number; p95: number; worst: number };
  isolated: boolean;
}

const q = (a: number[], p: number) => {
  if (a.length === 0) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] as number;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

export class FrameProbe {
  private intervals: number[] = [];
  private work: number[] = [];
  private frameWork = 0;
  private last = 0;
  private running = false;
  private generation = 0;

  addWork = (ms: number): void => {
    if (this.running) this.frameWork += ms;
  };

  start(): void {
    this.intervals = [];
    this.work = [];
    this.frameWork = 0;
    this.last = 0;
    this.running = true;
    // A loop from an earlier run may still have a frame queued; only the newest loop records.
    const gen = ++this.generation;
    const tick = (t: number) => {
      if (!this.running || gen !== this.generation) return;
      if (this.last) {
        this.intervals.push(t - this.last);
        this.work.push(this.frameWork);
      }
      this.frameWork = 0;
      this.last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  stop(): FrameStats {
    this.running = false;
    const iv = this.intervals;
    const med = q(iv, 0.5);
    return {
      frames: iv.length,
      p50: r2(med),
      p95: r2(q(iv, 0.95)),
      p99: r2(q(iv, 0.99)),
      worst: r2(Math.max(0, ...iv)),
      dropped: iv.filter((x) => x > 1.5 * med).length,
      work: {
        p50: r2(q(this.work, 0.5)),
        p95: r2(q(this.work, 0.95)),
        worst: r2(Math.max(0, ...this.work)),
      },
      isolated: globalThis.crossOriginIsolated === true,
    };
  }
}

export const nextFrame = (): Promise<number> => new Promise((r) => requestAnimationFrame(r));
export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Scripted scroll: writes scrollTop every frame at `pxPerSec` for `ms`, bouncing at the ends. */
export async function scriptedScroll(el: HTMLElement, pxPerSec: number, ms: number): Promise<void> {
  const max = el.scrollHeight - el.clientHeight;
  let dir = 1;
  let t0 = await nextFrame();
  const end = t0 + ms;
  let top = el.scrollTop;
  for (;;) {
    const t = await nextFrame();
    if (t >= end) break;
    top += dir * pxPerSec * ((t - t0) / 1000);
    t0 = t;
    if (top >= max) {
      top = max;
      dir = -1;
    } else if (top <= 0) {
      top = 0;
      dir = 1;
    }
    el.scrollTop = top;
  }
}
