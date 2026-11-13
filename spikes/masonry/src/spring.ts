// A damped spring sampled into a CSS linear() easing so WAAPI animations run
// on the compositor with spring feel. Limitation: a new animation always starts
// at zero velocity, so interruption keeps position but not momentum.

export interface Spring {
  stiffness: number;
  damping: number;
  mass?: number;
}

export const SPRING_OPEN: Spring = { stiffness: 380, damping: 36 };
export const SPRING_RELAYOUT: Spring = { stiffness: 420, damping: 40 };

/** Returns the easing string and the settle duration in ms. */
export function springEasing(s: Spring, samples = 48): { easing: string; duration: number } {
  const mass = s.mass ?? 1;
  const dt = 1 / 240;
  let x = 0;
  let v = 0;
  const pts: number[] = [0];
  let t = 0;
  let settled = 0;
  // simulate until settled (position within 0.1% and slow) or 2 s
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
  const out: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const k = Math.min(pts.length - 1, Math.round((i / samples) * (pts.length - 1)));
    out.push(i === samples ? '1' : pts[k].toFixed(4));
  }
  return { easing: `linear(${out.join(', ')})`, duration: Math.round(settled * 1000) };
}
