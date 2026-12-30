// The order `by_likeness` (contract 1.1.0; README.md, "By likeness") is a line that also fills a
// square: laid along a Hilbert curve, what lies near on the line lies near in the square, and what lies
// near in the square looks alike.

/** The curve is followed down to squares of this many halvings: finer than any library is long. */
const HALVINGS = 10;
const SIDE = 2 ** HALVINGS;

/** Where the curve is at a share of its length, 0 to 1, in a square of side 1 from its top left. */
export function curvePlace(share: number): { x: number; y: number } {
  let rest = Math.min(SIDE * SIDE - 1, Math.max(0, Math.floor(share * SIDE * SIDE)));
  let x = 0;
  let y = 0;
  for (let size = 1; size < SIDE; size *= 2) {
    const right = (rest >> 1) & 1;
    const down = (rest ^ right) & 1;
    if (!down) {
      if (right) {
        x = size - 1 - x;
        y = size - 1 - y;
      }
      [x, y] = [y, x];
    }
    x += size * right;
    y += size * down;
    rest >>= 2;
  }
  return { x: (x + 0.5) / SIDE, y: (y + 0.5) / SIDE };
}
