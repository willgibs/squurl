import { createLucideIcon } from "lucide-react";

/** The heights of the tiles in each column, in pixels of the icon's 16. */
const COLUMNS = [
  [4, 3, 2.5],
  [2.5, 5, 2],
  [5, 1.5, 3],
  [3, 3.5, 3],
];
const [TILE, GAP, EDGE] = [2, 1.5, 2];
/** Lucide's icons are drawn on 24. */
const UNIT = 24 / 16;

/**
 * See Everything: columns of tiles, as they stand there. Not a square of squares, which says "grid",
 * and the library is one already. On half pixels, so it is sharp on a Retina display.
 */
export const EverythingIcon = createLucideIcon(
  "everything",
  COLUMNS.flatMap((tiles, c) => {
    let y = EDGE;
    return tiles.map((height, i) => {
      const tile = {
        x: (EDGE + c * (TILE + GAP)) * UNIT,
        y: y * UNIT,
        width: TILE * UNIT,
        height: height * UNIT,
        rx: 0.5 * UNIT,
        fill: "currentColor",
        stroke: "none",
        key: `${c}.${i}`,
      };
      y += height + GAP;
      return ["rect", tile] as ["rect", typeof tile];
    });
  }),
);
