// Springs sampled into CSS linear() easings, so Web Animations run on the
// compositor with spring feel. The same samples are evaluated in JS, so a
// mid-flight interruption knows the current position without reading styles.
// Limitation: a new animation starts at zero velocity (position is kept,
// momentum is not).

export interface Spring {
  stiffness: number;
  damping: number;
  mass?: number;
}

/** A card opening into the focused view, and back. */
export const SPRING_MORPH: Spring = { stiffness: 380, damping: 36 };
/** Things taking new places: the grid laid out again, a board tidied up. */
export const SPRING_RELAYOUT: Spring = { stiffness: 420, damping: 40 };
/** Pictures that come a long way into the grid, from the start: slower, and as settled at the end. */
export const SPRING_ENTER: Spring = { stiffness: 260, damping: 32 };

export interface SampledEasing {
  /** CSS `linear(...)` easing string. */
  easing: string;
  /** Duration in ms. */
  duration: number;
  /** Progress at time t (ms), using the same piecewise-linear samples as the CSS. */
  at(t: number): number;
}

const SAMPLES = 48;

function fromPoints(points: number[], duration: number): SampledEasing {
  const easing = `linear(${points.map((p, i) => (i === points.length - 1 ? "1" : p.toFixed(4))).join(", ")})`;
  const last = points.length - 1;
  return {
    easing,
    duration,
    at(t) {
      if (!(t > 0)) return 0;
      if (t >= duration) return 1;
      const f = (t / duration) * last;
      const i = Math.floor(f);
      const a = points[i] as number;
      const b = i + 1 === last ? 1 : (points[i + 1] as number);
      return a + (b - a) * (f - i);
    },
  };
}

const springCache = new Map<string, SampledEasing>();

export function springEasing(s: Spring): SampledEasing {
  const key = `${s.stiffness}/${s.damping}/${s.mass ?? 1}`;
  const hit = springCache.get(key);
  if (hit) return hit;
  const mass = s.mass ?? 1;
  const dt = 1 / 240;
  let x = 0;
  let v = 0;
  let t = 0;
  const pts: number[] = [0];
  let settled = 0;
  while (t < 2) {
    const a = (-s.stiffness * (x - 1) - s.damping * v) / mass;
    v += a * dt;
    x += v * dt;
    t += dt;
    pts.push(x);
    if (Math.abs(x - 1) < 0.001 && Math.abs(v) < 0.01) {
      settled = t;
      break;
    }
  }
  if (!settled) settled = t;
  const out: number[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    out.push(pts[Math.min(pts.length - 1, Math.round((i / SAMPLES) * (pts.length - 1)))] as number);
  }
  const result = fromPoints(out, Math.round(settled * 1000));
  springCache.set(key, result);
  return result;
}

/** An ease-out curve as a sampled easing, for fades whose progress must be known mid-flight. */
export function easeOut(duration: number): SampledEasing {
  const pts: number[] = [];
  for (let i = 0; i <= SAMPLES; i++) pts.push(1 - (1 - i / SAMPLES) ** 3);
  return fromPoints(pts, duration);
}

export const lerp = (a: number, b: number, p: number): number => a + (b - a) * p;
