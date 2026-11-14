export {
  distance,
  duration,
  ease,
  type Motion,
  motionFor,
  prefersReducedMotion,
  scale,
  timing,
} from "./motion.ts";

/** Round 1 directions; only C ("Quiet glass") is carried forward. Kept for existing imports. */
export const directions = ["a", "b", "c"] as const;
export const schemes = ["light", "dark"] as const;

export type Direction = (typeof directions)[number];
export type Scheme = (typeof schemes)[number];
export type SchemePreference = Scheme | "system";

/**
 * Sets the colour scheme on the root. `system` removes the attribute so `tokens.css` follows the
 * OS preference by itself (no listener needed).
 */
export function applyScheme(
  preference: SchemePreference,
  root: HTMLElement = document.documentElement,
): void {
  if (preference === "system") delete root.dataset.scheme;
  else root.dataset.scheme = preference;
}
