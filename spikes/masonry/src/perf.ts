// In-page frame probe. Records rAF intervals, the grid's own per-frame work
// (window query + React render/commit) and card mounts, plus long tasks where
// the engine supports the Long Tasks API (Chromium yes, WebKit no).

export interface Stats {
  frames: number;
  intervals: { p50: number; p95: number; p99: number; worst: number; over8_3: number; over16_7: number; dropped: number };
  work: { p50: number; p95: number; worst: number; total: number };
  mounts: { perFrameP50: number; perFrameP95: number; perFrameWorst: number; total: number };
  longTasks: { supported: boolean; count: number; totalMs: number; worst: number };
  durationMs: number;
}

const q = (a: number[], p: number) => {
  if (a.length === 0) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const r2 = (n: number) => Math.round(n * 100) / 100;

class Probe {
  recording = false;
  private intervals: number[] = [];
  private work: number[] = [];
  private mountsPerFrame: number[] = [];
  private frameWork = 0;
  private frameMounts = 0;
  private last = 0;
  private t0 = 0;
  private longTasks: number[] = [];
  readonly longTaskSupported =
    typeof PerformanceObserver !== 'undefined' && (PerformanceObserver.supportedEntryTypes ?? []).includes('longtask');

  constructor() {
    if (this.longTaskSupported) {
      new PerformanceObserver((list) => {
        if (!this.recording) return;
        for (const e of list.getEntries()) this.longTasks.push(e.duration);
      }).observe({ type: 'longtask', buffered: false });
    }
  }

  start(): void {
    this.intervals = [];
    this.work = [];
    this.mountsPerFrame = [];
    this.longTasks = [];
    this.frameWork = 0;
    this.frameMounts = 0;
    this.recording = true;
    this.last = 0;
    this.t0 = performance.now();
    const tick = (t: number) => {
      if (!this.recording) return;
      if (this.last) {
        this.intervals.push(t - this.last);
        this.work.push(this.frameWork);
        this.mountsPerFrame.push(this.frameMounts);
      }
      this.frameWork = 0;
      this.frameMounts = 0;
      this.last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  addWork(ms: number): void {
    if (this.recording) this.frameWork += ms;
  }

  addMounts(n: number): void {
    if (this.recording) this.frameMounts += n;
  }

  stop(): Stats {
    this.recording = false;
    const iv = this.intervals;
    return {
      frames: iv.length,
      intervals: {
        p50: r2(q(iv, 0.5)),
        p95: r2(q(iv, 0.95)),
        p99: r2(q(iv, 0.99)),
        worst: r2(Math.max(0, ...iv)),
        over8_3: iv.filter((x) => x > 8.4).length,
        over16_7: iv.filter((x) => x > 17).length,
        // frames that took more than 1.5 vsync intervals (a visible hitch)
        dropped: iv.filter((x) => x > 1.5 * q(iv, 0.5)).length,
      },
      work: {
        p50: r2(q(this.work, 0.5)),
        p95: r2(q(this.work, 0.95)),
        worst: r2(Math.max(0, ...this.work)),
        total: r2(this.work.reduce((a, b) => a + b, 0)),
      },
      mounts: {
        perFrameP50: q(this.mountsPerFrame, 0.5),
        perFrameP95: q(this.mountsPerFrame, 0.95),
        perFrameWorst: Math.max(0, ...this.mountsPerFrame),
        total: this.mountsPerFrame.reduce((a, b) => a + b, 0),
      },
      longTasks: {
        supported: this.longTaskSupported,
        count: this.longTasks.length,
        totalMs: r2(this.longTasks.reduce((a, b) => a + b, 0)),
        worst: r2(Math.max(0, ...this.longTasks)),
      },
      durationMs: r2(performance.now() - this.t0),
    };
  }
}

export const probe = new Probe();
