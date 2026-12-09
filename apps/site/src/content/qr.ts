// The Shortcut's QR code as module rows and one SVG path, made at build time (guides.tsx draws it
// as inline SVG: the CSP allows no data: image).
// qrcode-generator is a devDependency imported only here, by the prerender: none of it ships.
import qrcode from "qrcode-generator";

/** The dark modules of the code for `text`, one row of booleans per module row. */
export function qrMatrix(text: string): boolean[][] {
  const code = qrcode(0, "M");
  code.addData(text, "Byte");
  code.make();
  const n = code.getModuleCount();
  return Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, c) => code.isDark(r, c)),
  );
}

/** One path for every run of dark modules: `M<x> <y>h<run>v1h-<run>z`, row by row. */
export function qrPath(matrix: boolean[][]): string {
  let d = "";
  matrix.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let run = 1;
      while (row[x + run]) run++;
      d += `M${x} ${y}h${run}v1h-${run}z`;
      x += run - 1;
    }
  });
  return d;
}
