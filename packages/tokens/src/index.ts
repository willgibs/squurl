export {
  distance,
  duration,
  ease,
  prefersReducedMotion,
  scale,
  timing,
} from "./motion.ts";

export const schemes = ["light", "dark"] as const;

export type Scheme = (typeof schemes)[number];
