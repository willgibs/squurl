/**
 * More Like This in the Inspector's label: the nearest pictures, whole, set as one line that fills
 * the label's width, all at one height. As many as bring that height to a thumbnail's: three wide
 * ones, or five tall ones.
 */

/** The tallest the line gets; one or two pictures alone stop here and leave the rest empty. */
export const ROW_MOST = 80;
/** Between two pictures. */
export const ROW_GAP = 6;
/** The most the line asks for: the narrowest pictures it draws, side by side. */
export const ROW_ASKS = 6;
/** Beyond these shapes a picture is cut, from its foot or its sides: whole, it would be a line. */
const NARROWEST = 0.4;
const WIDEST = 3;

/** Each picture's width in the line and the line's height, on whole pixels. */
export function similarRow(
  sizes: readonly { width: number; height: number }[],
  width: number,
): { height: number; widths: number[] } {
  const ratios = sizes.map(({ width: w, height: h }) =>
    w > 0 && h > 0 ? Math.min(WIDEST, Math.max(NARROWEST, w / h)) : 1,
  );
  let sum = 0;
  for (let n = 1; n <= ratios.length; n++) {
    sum += ratios[n - 1] as number;
    const height = (width - ROW_GAP * (n - 1)) / sum;
    if (height <= ROW_MOST) return line(ratios.slice(0, n), height, width);
  }
  return line(ratios, ROW_MOST);
}

/** Widths rounded so that they still add up: the last picture ends exactly at the line's end. */
function line(ratios: readonly number[], height: number, end?: number) {
  let x = 0;
  const widths = ratios.map((r, i) => {
    const last = i === ratios.length - 1 && end !== undefined;
    const to = last ? end : x + r * height;
    const w = Math.round(to) - Math.round(x);
    x = to + ROW_GAP;
    return w;
  });
  return { height: Math.round(height), widths };
}
