// Makes every icon file from the masters in brand/kit/icon/ (`just icons`); `--check` writes nothing
// and fails when a made file is stale. Plain Node: the pictures are drawn here and written with zlib.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

type Point = readonly [number, number];
type Rgba = readonly [number, number, number, number];
type Stop = { at: number; color: Rgba };
/** A fill: one color, or a gradient in units of the shape's own box, as SVG's default is. */
type Paint =
  | { kind: "flat"; color: Rgba }
  | { kind: "linear"; stops: Stop[] }
  | { kind: "radial"; cx: number; cy: number; r: number; stops: Stop[] };
type Shape = { rings: Point[][]; box: readonly [number, number, number, number]; paint: Paint };

const SS = 16; // rows sampled per pixel; across a row the cover is exact

function attrs(tag: string): Map<string, string> {
  return new Map(
    [...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1] as string, m[2] as string]),
  );
}

function colorOf(hex: string, opacity = "1"): Rgba {
  const long = hex.replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3");
  if (!/^#[0-9a-f]{6}$/i.test(long)) throw new Error(`not a color this script draws: ${hex}`);
  const at = (i: number) => Number.parseInt(long.slice(i, i + 2), 16);
  return [at(1), at(3), at(5), Number(opacity)];
}

/** The ring just inside or outside a closed outline, `by` units away: half of a stroke's width. */
function offset(ring: Point[], by: number): Point[] {
  const n = ring.length;
  const normal = (a: Point, b: Point): Point => {
    const l = Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);
    return [(b[1] - a[1]) / l, (a[0] - b[0]) / l];
  };
  return ring.map((p, i) => {
    const u = normal(ring[(i + n - 1) % n] as Point, p);
    const v = normal(p, ring[(i + 1) % n] as Point);
    const k = by / (1 + u[0] * v[0] + u[1] * v[1]);
    return [p[0] + (u[0] + v[0]) * k, p[1] + (u[1] + v[1]) * k];
  });
}

/**
 * The shapes of a master, in drawing order. It reads what the kit's icon files are made of: straight
 * outlines, full-size rects, top-to-bottom and radial gradients, one color. Anything else is an
 * error, so a master this script cannot draw never makes a wrong picture.
 */
export function readShapes(svg: string): Shape[] {
  if (!/^<svg [^>]*viewBox="0 0 100 100"[^>]*>/.test(svg) || !svg.trimEnd().endsWith("</svg>"))
    throw new Error("a master is one whole SVG on a 100 by 100 box");
  const paints = new Map<string, Paint>();
  for (const [all, kind, head, body] of svg.matchAll(
    /<(linear|radial)Gradient ([^>]*)>(.*?)<\/\1Gradient>/g,
  )) {
    const a = attrs(head as string);
    const stops = [...(body as string).matchAll(/<stop [^>]*>/g)].map((m) => {
      const s = attrs(m[0]);
      const at = Number(s.get("offset"));
      return { at, color: colorOf(s.get("stop-color") ?? "", s.get("stop-opacity")) };
    });
    const down = ["x1", "y1", "x2", "y2"].map((k) => a.get(k)).join(" ") === "0 0 0 1";
    if (stops.length < 2 || (kind === "linear" && !down))
      throw new Error(`not a gradient this script draws: ${all.slice(0, 80)}`);
    const n = (k: string) => Number(a.get(k));
    paints.set(
      `url(#${a.get("id")})`,
      kind === "linear"
        ? { kind, stops }
        : { kind: "radial", cx: n("cx"), cy: n("cy"), r: n("r"), stops },
    );
  }
  const paintOf = (v: string | undefined): Paint =>
    paints.get(v ?? "") ?? { kind: "flat", color: colorOf(v ?? "") };
  const shapes: Shape[] = [];
  const body = svg.slice(svg.indexOf(">") + 1, svg.lastIndexOf("</svg>"));
  for (const tag of body.replace(/<defs>.*?<\/defs>/s, "").match(/<[^>]*>?/g) ?? []) {
    const a = attrs(tag);
    let ring: Point[];
    if (tag.startsWith("<rect ") && a.get("width") === "100" && a.get("height") === "100")
      ring = [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
      ];
    else {
      const d = a.get("d") ?? "";
      if (!tag.startsWith("<path ") || !/^M[\d. ]+(L[\d. ]+)+Z$/.test(d.replace(/ L/g, "L").trim()))
        throw new Error(`not a shape this script draws: ${tag.slice(0, 80)}`);
      ring = d
        .replace("Z", "")
        .split(/[ML]/)
        .slice(1)
        .map((p) => p.trim().split(/ +/).map(Number) as unknown as Point);
      const [first, last] = [ring[0] as Point, ring[ring.length - 1] as Point];
      if (first[0] === last[0] && first[1] === last[1]) ring.pop();
    }
    const xs = ring.map((p) => p[0]);
    const ys = ring.map((p) => p[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const;
    if (box.some((v) => !Number.isFinite(v))) throw new Error("a damaged outline in a master");
    if (a.get("fill") !== "none")
      shapes.push({ rings: [ring], box, paint: paintOf(a.get("fill")) });
    if (a.has("stroke")) {
      const half = Number(a.get("stroke-width")) / 2;
      const rings = [offset(ring, half), offset(ring, -half)];
      shapes.push({ rings, box, paint: paintOf(a.get("stroke")) });
    }
  }
  if (shapes.length === 0) throw new Error("a master with nothing in it");
  return shapes;
}

function colorAt(paint: Paint, x: number, y: number): Rgba {
  if (paint.kind === "flat") return paint.color;
  const t =
    paint.kind === "linear" ? y : Math.sqrt((x - paint.cx) ** 2 + (y - paint.cy) ** 2) / paint.r;
  const s = paint.stops;
  const first = s[0] as Stop;
  if (t <= first.at) return first.color;
  for (let i = 1; i < s.length; i++) {
    const [a, b] = [s[i - 1] as Stop, s[i] as Stop];
    if (t > b.at) continue;
    const k = (t - a.at) / (b.at - a.at);
    const mix = (j: 0 | 1 | 2 | 3) => a.color[j] + (b.color[j] - a.color[j]) * k;
    return [mix(0), mix(1), mix(2), mix(3)];
  }
  return (s[s.length - 1] as Stop).color;
}

/** How much of each pixel the rings cover (even-odd), `scale` pixels per unit from `origin`. */
function cover(rings: Point[][], n: number, scale: number, origin: number): Float64Array {
  const out = new Float64Array(n * n);
  for (let row = 0; row < n * SS; row++) {
    const y = (row + 0.5) / SS;
    const cuts: number[] = [];
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = ring[i] as Point;
        const [bx, by] = ring[(i + 1) % ring.length] as Point;
        const [y0, y1] = [ay * scale + origin, by * scale + origin];
        if (y0 <= y === y1 <= y) continue;
        cuts.push((ax + ((bx - ax) * (y - y0)) / (y1 - y0)) * scale + origin);
      }
    cuts.sort((a, b) => a - b);
    const j = Math.floor(row / SS);
    for (let c = 0; c + 1 < cuts.length; c += 2) {
      const from = Math.max(0, cuts[c] as number);
      const to = Math.min(n, cuts[c + 1] as number);
      for (let i = Math.floor(from); i < to; i++) {
        const k = j * n + i;
        out[k] = (out[k] as number) + (Math.min(to, i + 1) - Math.max(from, i)) / SS;
      }
    }
  }
  return out;
}

/** A master drawn n by n, RGBA, centered, `scale` pixels per unit of its 100 by 100 box. */
export function draw(shapes: Shape[], n: number, scale: number): Uint8Array {
  const origin = n / 2 - 50 * scale;
  const acc = new Float64Array(n * n * 4); // premultiplied, 0 to 1 alpha
  for (const { rings, box, paint } of shapes) {
    const cov = cover(rings, n, scale, origin);
    const unit = (p: number, lo: number, hi: number) =>
      ((p + 0.5 - origin) / scale - lo) / (hi - lo);
    for (let k = 0; k < n * n; k++) {
      const c = cov[k] as number;
      if (c === 0) continue;
      const x = unit(k % n, box[0], box[2]);
      const y = unit(Math.floor(k / n), box[1], box[3]);
      const [r, g, b, o] = colorAt(paint, x, y);
      const a = c * o;
      for (const [j, v] of [r, g, b, 1].entries())
        acc[k * 4 + j] = v * a + (acc[k * 4 + j] as number) * (1 - a);
    }
  }
  const out = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    const a = acc[k * 4 + 3] as number;
    if (a === 0) continue;
    for (let j = 0; j < 3; j++) out[k * 4 + j] = Math.round((acc[k * 4 + j] as number) / a);
    out[k * 4 + 3] = Math.round(a * 255);
  }
  return out;
}

const CRC = Array.from({ length: 256 }, (_, k) => {
  let c = k;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = (CRC[(c ^ x) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** An 8-bit RGBA PNG, no filter, deflated. */
export function encodePng(n: number, rgba: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(n, 0);
  ihdr.writeUInt32BE(n, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(n * (n * 4 + 1));
  for (let j = 0; j < n; j++)
    raw.set(rgba.subarray(j * n * 4, (j + 1) * n * 4), j * (n * 4 + 1) + 1);
  return Buffer.concat([
    SIG,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", new Uint8Array()),
  ]);
}

const srgb = (hex: string) =>
  `srgb:${colorOf(hex)
    .slice(0, 3)
    .map((v) => (v / 255).toFixed(5))
    .join(",")},1.00000`;

/** The app's layered icon: the halftone mark, flat, on the kit's graphite. macOS draws the tile's
 * shape, rim and tinted versions itself, and one drawing at every size. */
function iconJson(background: string): string {
  const stops = [...background.matchAll(/stop-color="(#[0-9a-f]{6})"/g)].map((m) => m[1] as string);
  if (stops.length !== 2) throw new Error("the background layer needs two colors, top and bottom");
  const ground = {
    "linear-gradient": stops.map(srgb),
    orientation: { start: { x: 0.5, y: 0 }, stop: { x: 0.5, y: 1 } },
  };
  const icon = {
    fill: ground,
    // Without this the Dark appearance takes the system's own black in place of the graphite.
    "fill-specializations": [{ value: ground }, { appearance: "dark", value: ground }],
    groups: [
      {
        // Glass and its shadow blur the dots together below 64 px.
        layers: [{ glass: false, "image-name": "mark.svg", name: "mark" }],
        shadow: { kind: "none", opacity: 0.5 },
        specular: false,
        translucency: { enabled: false, value: 0.5 },
      },
    ],
    "supported-platforms": { squares: ["macOS"] },
  };
  return `${JSON.stringify(icon, null, 2)}\n`;
}

/** The sizes an .icns holds, by the name each has in it: the picture's own pixels, from 16 to 512
 * points, once and twice as fine. */
const ICNS: readonly (readonly [type: string, pixels: number])[] = [
  ["ic04", 16],
  ["ic05", 32],
  ["ic11", 32],
  ["ic12", 64],
  ["ic07", 128],
  ["ic13", 256],
  ["ic08", 256],
  ["ic14", 512],
  ["ic09", 512],
  ["ic10", 1024],
];

/**
 * The two smallest sizes as macOS reads them, which is no PNG: the alpha, red, green and blue of all
 * pixels one after the other, each packed. A byte below 128 comes before that many and one more as
 * they are, one from 128 on before a single one that stands for 125 fewer.
 */
export function encodeArgb(rgba: Uint8Array): Buffer {
  const out: number[] = [...Buffer.from("ARGB", "latin1")];
  for (const channel of [3, 0, 1, 2]) {
    const all = rgba.filter((_, i) => i % 4 === channel);
    const run = (at: number) => {
      let n = 1;
      while (n < 130 && at + n < all.length && all[at + n] === all[at]) n++;
      return n;
    };
    for (let at = 0; at < all.length; ) {
      const same = run(at);
      if (same >= 3) {
        out.push(same + 125, all[at] as number);
        at += same;
        continue;
      }
      const from = at;
      while (at < all.length && at - from < 128 && run(at) < 3) at++;
      out.push(at - from - 1, ...all.subarray(from, at));
    }
  }
  return Buffer.from(out);
}

/** An .icns: a head, then each picture behind its type and length, a PNG but for the two smallest. */
export function encodeIcns(rgba: (pixels: number) => Uint8Array): Buffer {
  const part = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.write(type, "latin1");
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  };
  const picture = (type: string, n: number) =>
    /^ic0[45]$/.test(type) ? encodeArgb(rgba(n)) : encodePng(n, rgba(n));
  return part("icns", Buffer.concat(ICNS.map(([type, n]) => part(type, picture(type, n)))));
}

/** The share of a master's box its tile takes: 46 units each way from the center. */
const TILE = 92;

/** Every made file, by its path from the repository's root. The halftone is the app icon's alone;
 * every smaller use is the solid mark. */
export function render(root: string): Map<string, Buffer> {
  const read = (f: string) => readFileSync(join(root, "brand/kit/icon", f));
  const tile = readShapes(read("app-icon-solid.svg").toString());
  const square = ["layers/background.svg", "layers/mark-solid.svg"].flatMap((f) =>
    readShapes(read(f).toString()),
  );
  // A page of pictures, and one with fewer and larger ones where a line is a pixel wide.
  const page = readShapes(read("collection-file.svg").toString());
  const smallPage = readShapes(read("collection-file-small.svg").toString());
  const collection = (n: number) => draw(n > 32 ? page : smallPage, n, n / 100);
  // `side`: how many of the picture's pixels the tile takes.
  const png = (n: number, side = n) => encodePng(n, draw(tile, n, side / TILE));
  return new Map<string, Buffer>([
    [
      "native/App/AppIcon.icon/icon.json",
      Buffer.from(iconJson(read("layers/background.svg").toString())),
    ],
    ["native/App/AppIcon.icon/Assets/mark.svg", read("layers/mark.svg")],
    ["native/App/CollectionFile.icns", encodeIcns(collection)],
    ["apps/extension/public/icon/16.png", png(16)],
    ["apps/extension/public/icon/32.png", png(32)],
    ["apps/extension/public/icon/48.png", png(48)],
    // The Chrome Web Store asks for 16 clear pixels around a 96 px picture.
    ["apps/extension/public/icon/128.png", png(128, 96)],
    ["apps/site/src/static/favicon-16.png", png(16)],
    ["apps/site/src/static/favicon-32.png", png(32)],
    // iOS cuts the corners itself, so this one is a full square.
    ["apps/site/src/static/apple-touch-icon.png", encodePng(180, draw(square, 180, 1.8))],
    ["apps/site/src/static/app-icon.svg", read("app-icon.svg")],
    ["apps/site/src/static/app-icon-solid.svg", read("app-icon-solid.svg")],
  ]);
}

/** The made files that are missing or differ from what the masters make. */
export function stale(root: string, files: Map<string, Buffer>): string[] {
  return [...files]
    .filter(([f, want]) => {
      const p = join(root, f);
      if (!existsSync(p)) return true;
      // Exact: Node's zlib (level 9) writes the same bytes on Linux CI and on a Mac, arm64 or x86_64.
      return !readFileSync(p).equals(want);
    })
    .map(([f]) => f);
}

function main(): void {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const files = render(root);
  if (process.argv.includes("--check")) {
    const bad = stale(root, files);
    if (bad.length) {
      for (const f of bad) console.error(`stale: ${f} differs from what brand/kit/icon/ makes`);
      console.error("Run `just icons` and commit the result.");
      process.exit(1);
    }
    console.error(`icons: no drift (${files.size} made files match brand/kit/icon/)`);
    return;
  }
  rmSync(join(root, "native/App/AppIcon.icon"), { recursive: true, force: true });
  for (const [f, c] of files) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), c);
  }
  console.error(`icons: wrote ${files.size} files`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
