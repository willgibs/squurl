export const directions = ["a", "b", "c"] as const;
export const schemes = ["light", "dark"] as const;

export type Direction = (typeof directions)[number];
export type Scheme = (typeof schemes)[number];
