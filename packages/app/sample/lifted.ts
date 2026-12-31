// The samples whose things were lifted out of their pictures beforehand, by the app's own code: a browser
// cannot find them itself. Each has a point on every thing in it, as `subjects.json` of the mock core
// names them (lifted.test.ts), and a picture of each choice among them: `prod-14.0`, `pack-24.02`.
import type { BoardLift, PicturePoint } from "@squurl/api/types";

export const LIFTED: Readonly<Record<string, readonly (readonly [x: number, y: number])[]>> = {
  "flora-04": [[0.516, 0.483]],
  "food-02": [[0.5, 0.411]],
  "glass-27": [[0.647, 0.694]],
  "pack-24": [
    [0.774, 0.54],
    [0.231, 0.59],
    [0.507, 0.556],
  ],
  "prod-04": [[0.31, 0.614]],
  "prod-08": [[0.577, 0.423]],
  "prod-10": [[0.616, 0.535]],
  "prod-14": [[0.509, 0.573]],
  "prod-18": [[0.392, 0.399]],
  "space-02": [[0.351, 0.345]],
};

/** The picture of what is lifted out of a sample; undefined for one that nothing was lifted out of. */
export function samplesLifted(file: string, lift: BoardLift): string | undefined {
  const things = LIFTED[file];
  if (!things) return undefined;
  const nearest = (p: PicturePoint) => {
    const far = things.map(([x, y]) => Math.hypot(x - p.x, y - p.y));
    return far.indexOf(Math.min(...far));
  };
  const which = new Set(lift.at ? lift.at.map(nearest) : things.keys());
  return `./samples/lifted/${file}.${[...which].sort().join("")}.webp`;
}
