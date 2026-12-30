export { onColors } from "./colors.ts";
export {
  distance,
  duration,
  ease,
  prefersReducedMotion,
  scale,
  timing,
} from "./motion.ts";
export {
  easeOut,
  lerp,
  type SampledEasing,
  SPRING_ENTER,
  SPRING_MORPH,
  SPRING_RELAYOUT,
  type Spring,
  springEasing,
  springKick,
} from "./spring.ts";

export const schemes = ["light", "dark"] as const;

export type Scheme = (typeof schemes)[number];
