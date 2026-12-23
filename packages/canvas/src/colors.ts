/** What a color is called, for one who hears it, and how alike two colors look. */

interface Lab {
  /** From 0, black, to 1, white. */
  light: number;
  a: number;
  b: number;
}

/** The light in each step of a channel. */
const LINEAR = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

/** OKLab, in which a distance is about as large as it looks. */
export function labOf(hex: string): Lab {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return labOfRgb(r, g, b);
}

/** The same from its three channels, from 0 to 255. */
export function labOfRgb(red: number, green: number, blue: number): Lab {
  const [r, g, b] = [LINEAR[red] ?? 0, LINEAR[green] ?? 0, LINEAR[blue] ?? 0];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    light: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** The hue in degrees: red about 25, yellow 105, green 145, blue 260. */
export const hueOf = ({ a, b }: Lab): number => ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
export const chromaOf = ({ a, b }: Lab): number => Math.hypot(a, b);

/** Under this there is no hue to speak of. */
export const GRAY = 0.025;

const HUES: readonly (readonly [number, string])[] = [
  [8, "pink"],
  [38, "red"],
  [72, "orange"],
  [112, "yellow"],
  [165, "green"],
  [215, "teal"],
  [282, "blue"],
  [320, "purple"],
  [361, "pink"],
];

/** "Dark blue", "Light gray", "Black": the plainest words for a color. */
export function colorWords(hex: string): string {
  const lab = labOf(hex);
  const { light } = lab;
  const chroma = chromaOf(lab);
  if (light < 0.22) return "Black";
  if (light > 0.96 && chroma < GRAY) return "White";
  const shade = light < 0.45 ? "Dark " : light > 0.77 ? "Light " : "";
  let hue = chroma < GRAY ? "gray" : (HUES.find(([to]) => hueOf(lab) < to)?.[1] ?? "gray");
  // Dark orange and dark yellow have a name of their own, and so do the palest of them.
  if (hue === "orange" || hue === "yellow") {
    if (light < 0.62) hue = "brown";
    else if (chroma < 0.07) return "Beige";
  }
  return shade ? `${shade}${hue}` : `${hue[0]?.toUpperCase()}${hue.slice(1)}`;
}

/** The same with its six digits, as a color is named on a board and in the choice of one. */
export const colorName = (hex: string): string =>
  /^#[0-9a-f]{6}$/i.test(hex) ? `${colorWords(hex)}, ${hex.slice(1).toUpperCase()}` : "Color";

/** How far apart two colors look; under about 0.04 they are hard to tell apart in small swatches. */
export function apart(one: Lab, other: Lab): number {
  return Math.hypot(one.light - other.light, one.a - other.a, one.b - other.b);
}
