// Springs sampled into CSS linear() easings, so Web Animations run on the
// compositor with spring feel. The same samples are evaluated in JS, so a
// mid-flight interruption knows the current position without reading styles.
// An easing starts at rest. What is sent elsewhere in the middle of its way keeps its speed too with
// `springKick`: a spring is linear, so the way from rest and the way of a push are simply added.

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

/** A spring let go at 0, `v` a second fast, on its way to `to`: where it is each 240th of a second. */
function release(s: Spring, to: number, v: number, seconds: number): { at: number[]; t: number } {
  const mass = s.mass ?? 1;
  const dt = 1 / 240;
  let x = 0;
  let t = 0;
  const at = [0];
  while (t < seconds) {
    v += ((-s.stiffness * (x - to) - s.damping * v) / mass) * dt;
    x += v * dt;
    t += dt;
    at.push(x);
    if (to !== 0 && Math.abs(x - to) < 0.001 && Math.abs(v) < 0.01) break;
  }
  return { at, t };
}

const cached = <T>(make: (s: Spring) => T): ((s: Spring) => T) => {
  const made = new Map<string, T>();
  return (s) => {
    const key = `${s.stiffness}/${s.damping}/${s.mass ?? 1}`;
    const hit = made.get(key) ?? make(s);
    made.set(key, hit);
    return hit;
  };
};

export const springEasing = cached((s: Spring): SampledEasing => {
  const { at, t } = release(s, 1, 0, 2);
  const out: number[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    out.push(at[Math.min(at.length - 1, Math.round((i / SAMPLES) * (at.length - 1)))] as number);
  }
  return fromPoints(out, Math.round(t * 1000));
});

/**
 * How far a push of 1 px a millisecond takes something from where the spring holds it, `t` ms later,
 * in px: out, and back to 0 by the time the spring's own easing is over.
 */
export const springKick = cached((s: Spring): ((t: number) => number) => {
  const { duration } = springEasing(s);
  const { at } = release(s, 0, 1000, duration / 1000);
  return (t) => {
    if (!(t > 0) || t >= duration) return 0;
    const f = (t / duration) * (at.length - 1);
    const i = Math.floor(f);
    // The last of it, too little to see, is let go evenly, so that it ends where it should.
    return lerp(at[i] as number, at[i + 1] as number, f - i) * Math.min(1, (duration - t) / 40);
  };
});

/** An ease-out curve as a sampled easing, for fades whose progress must be known mid-flight. */
export function easeOut(duration: number): SampledEasing {
  const pts: number[] = [];
  for (let i = 0; i <= SAMPLES; i++) pts.push(1 - (1 - i / SAMPLES) ** 3);
  return fromPoints(pts, duration);
}

export const lerp = (a: number, b: number, p: number): number => a + (b - a) * p;
