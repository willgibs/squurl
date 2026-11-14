/**
 * Motion tokens for TypeScript (WAAPI, JS-driven springs, tests). Values mirror `tokens.css`;
 * `index.test.ts` fails if they drift. In CSS, prefer the custom properties: they already switch
 * under Reduce Motion.
 */

export const ease = {
  /** Small reveals. */
  standard: "cubic-bezier(0.2, 0, 0, 1)",
  /** Anything that moves position. */
  travel: "cubic-bezier(0.32, 0.72, 0, 1)",
} as const;

/** Durations in milliseconds. */
export const duration = {
  select: 90,
  hoverIn: 120,
  hoverOut: 80,
  crossfade: 160,
  paletteIn: 180,
  paletteOut: 120,
  barIn: 220,
  barOut: 140,
  focusOpen: 280,
  agentMove: 400,
  /** PLACEHOLDER (handoff): blur-up image fade. */
  imageFade: 240,
  /** Every transition under Reduce Motion. */
  reduced: 120,
} as const;

/** Distances in CSS px and scale factors. */
export const distance = {
  liftHover: -2,
  riseBar: 12,
  shiftPanel: 16,
} as const;

export const scale = {
  paletteFrom: 0.98,
  tickFrom: 0.8,
} as const;

/** Waits in milliseconds; Reduce Motion does not change them. */
export const timing = {
  /** Hover before a tooltip opens; moving from one tooltip to the next skips it. */
  tooltipDelay: 600,
  /** A toast leaves on its own after this; it pauses while hovered. */
  toastTimeout: 5000,
} as const;

export type DurationName = keyof typeof duration;

export interface Motion {
  ease: typeof ease;
  duration: Record<DurationName, number>;
  distance: Record<keyof typeof distance, number>;
  scale: Record<keyof typeof scale, number>;
}

/** Motion values with Reduce Motion applied: every move becomes a short crossfade. */
export function motionFor(reduced: boolean): Motion {
  if (!reduced) return { ease, duration, distance, scale };
  const d = Object.fromEntries(Object.keys(duration).map((k) => [k, duration.reduced])) as Record<
    DurationName,
    number
  >;
  d.agentMove = 0;
  return {
    ease,
    duration: d,
    distance: { liftHover: 0, riseBar: 0, shiftPanel: 0 },
    scale: { paletteFrom: 1, tickFrom: 1 },
  };
}

/** True when the root forces reduced motion, or the system asks for it and the root does not opt out. */
export function prefersReducedMotion(root: HTMLElement = document.documentElement): boolean {
  const forced = root.dataset.motion;
  if (forced === "reduce") return true;
  if (forced === "full") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
