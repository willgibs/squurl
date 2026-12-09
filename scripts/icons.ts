// Makes every icon file from the two masters in brand/icon/ (`just icons`); `--check` writes nothing
// and fails when a made file is stale. Plain Node: the pixels are drawn here and written with zlib.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

export type Cell = { x: number; y: number; kind: "cap" | "nut" };
export type Mark = {
  inset?: number;
  cell?: number;
  micro?: boolean;
  radius?: number;
  rim?: number;
};

const CAP = [0x8e, 0x8e, 0x93];
const NUT = [0x16, 0x16, 0x16];
const SS = 16; // samples per pixel side for the tile's corner and rim

/** The acorn's cells from a master: rects in the crispEdges group, `unit` drawing units per cell, on a
 * `cols` by `rows` grid. Anything else in the group (another color, a cell off the grid or outside
 * it, a cell drawn twice) is an error, so a damaged master never makes a wrong picture. */
export function readCells(
  svg: string,
  unit: number,
  ox: number,
  oy: number,
  cols: number,
  rows: number,
): Cell[] {
  const parts = svg.split('<g shape-rendering="crispEdges">');
  const body = parts[1]?.split("</g>")[0] ?? "";
  if (parts.length !== 2 || !svg.trimEnd().endsWith("</g></svg>") || body === "")
    throw new Error("a master needs one crispEdges group of rects, closed by </g></svg>");
  const rects = body.match(/<[^<]*/g) ?? [];
  const seen = new Set<string>();
  const cells: Cell[] = [];
  for (const r of rects) {
    const m =
      /^<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(#8E8E93|#161616)"\/>$/.exec(
        r,
      );
    const x = Number(m?.[1]);
    const y = Number(m?.[2]);
    const w = Number(m?.[3]);
    const h = Number(m?.[4]);
    if (!m || (x - ox) % unit || (y - oy) % unit || w % unit || !w || h !== unit)
      throw new Error(`not a whole cell of the acorn in one of its two colors: ${r}`);
    for (let k = 0; k < w / unit; k++) {
      const c: Cell = {
        x: (x - ox) / unit + k,
        y: (y - oy) / unit,
        kind: m[5] === "#8E8E93" ? "cap" : "nut",
      };
      if (c.x < 0 || c.y < 0 || c.x >= cols || c.y >= rows || seen.has(`${c.x},${c.y}`))
        throw new Error(`a cell outside the ${cols} by ${rows} grid or drawn twice: ${r}`);
      seen.add(`${c.x},${c.y}`);
      cells.push(c);
    }
  }
  return cells;
}

/** Inside a rounded rect (x, y, side s, corner r)? */
function inRound(px: number, py: number, x: number, y: number, s: number, r: number): boolean {
  if (px < x || py < y || px > x + s || py > y + s) return false;
  const cx = Math.min(Math.max(px, x + r), x + s - r);
  const cy = Math.min(Math.max(py, y + r), y + s - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
}

/** Board R18-1's `mark`: the acorn on its tile, n by n RGBA, cells on whole pixels. */
export function drawMark(n: number, big: Cell[], micro: Cell[], o: Mark = {}): Uint8Array {
  const { inset = 0, cell = 1, rim = 0.12 } = o;
  const s = n - 2 * inset;
  const r = o.radius ?? Math.round(s * 0.225 * 100) / 100;
  const [cells, cw, ch] = o.micro ? [micro, 8, 8] : [big, 14, 16];
  const out = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let tile = 0;
      let band = 0;
      for (let a = 0; a < SS; a++) {
        for (let b = 0; b < SS; b++) {
          const x = i + (a + 0.5) / SS;
          const y = j + (b + 0.5) / SS;
          if (inRound(x, y, inset, inset, s, r)) tile++;
          // The rim: a 0.5 stroke on the rect inset by 0.25, as SVG draws it.
          if (
            inRound(x, y, inset, inset, s, r + 0.25) &&
            !inRound(x, y, inset + 0.5, inset + 0.5, s - 1, r - 0.25)
          )
            band++;
        }
      }
      const ta = tile / (SS * SS);
      const ra = (rim * band) / (SS * SS);
      const alpha = ra + ta * (1 - ra); // black rim over the white tile
      const v = alpha > 0 ? (255 * ta * (1 - ra)) / alpha : 0;
      out.set(
        [Math.round(v), Math.round(v), Math.round(v), Math.round(alpha * 255)],
        (j * n + i) * 4,
      );
    }
  }
  const ox = Math.floor((n - cw * cell) / 2);
  const oy = Math.floor((n - ch * cell) / 2);
  for (const c of cells) {
    for (let dy = 0; dy < cell; dy++) {
      for (let dx = 0; dx < cell; dx++) {
        out.set(
          [...(c.kind === "cap" ? CAP : NUT), 255],
          ((oy + c.y * cell + dy) * n + ox + c.x * cell + dx) * 4,
        );
      }
    }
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

const WHITE = "srgb:1.00000,1.00000,1.00000,1.00000";
const DARK_NUT = "srgb:0.89804,0.89804,0.90588,1.00000"; // #E5E5E7

/** One layer of the app's icon: the round 7 drawing's rects of one color, on the tile's own square. */
function layerSvg(master: string, fill: string): string {
  const rects = [...(master.split("crispEdges")[1] ?? "").matchAll(/<rect [^>]*\/>/g)]
    .map((m) => m[0])
    .filter((r) => r.includes(fill));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="12.5 12.5 103 103">${rects.join("")}</svg>\n`;
}

const ICON_JSON = {
  fill: { solid: WHITE },
  "fill-specializations": [{ value: { solid: WHITE } }, { appearance: "dark", value: "automatic" }],
  groups: [
    { layers: [{ "image-name": "cap.svg", name: "cap" }] },
    {
      layers: [
        {
          "image-name": "nut.svg",
          name: "nut",
          "fill-specializations": [
            { appearance: "dark", value: { solid: DARK_NUT } },
            // Tinted, and Clear which takes it: a white nut, so the acorn shows on the tinted tile.
            { appearance: "tinted", value: { solid: WHITE } },
          ],
        },
      ],
    },
  ],
  "supported-platforms": { squares: ["macOS"] },
};

/** Every made file, by its path from the repository's root. */
export function render(root: string): Map<string, Buffer> {
  const app = readFileSync(join(root, "brand/icon/app-icon.svg"), "utf8");
  const big = readCells(app, 4, 36, 32, 14, 16);
  const micro = readCells(
    readFileSync(join(root, "brand/icon/acorn-16.svg"), "utf8"),
    1,
    0,
    0,
    8,
    8,
  );
  const png = (n: number, o: Mark) => encodePng(n, drawMark(n, big, micro, o));
  return new Map<string, Buffer>([
    ["native/App/AppIcon.icon/icon.json", Buffer.from(`${JSON.stringify(ICON_JSON, null, 2)}\n`)],
    ["native/App/AppIcon.icon/Assets/cap.svg", Buffer.from(layerSvg(app, "#8E8E93"))],
    ["native/App/AppIcon.icon/Assets/nut.svg", Buffer.from(layerSvg(app, "#161616"))],
    ["apps/extension/public/icon/16.png", png(16, { inset: 1, micro: true })],
    ["apps/extension/public/icon/32.png", png(32, { inset: 1 })],
    ["apps/extension/public/icon/48.png", png(48, { inset: 1, cell: 2 })],
    ["apps/extension/public/icon/128.png", png(128, { inset: 16, cell: 4, radius: 21.6 })],
    ["apps/site/src/static/favicon-16.png", png(16, { micro: true })],
    ["apps/site/src/static/favicon-32.png", png(32, {})],
    ["apps/site/src/static/apple-touch-icon.png", png(180, { cell: 6, radius: 0, rim: 0 })],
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
      for (const f of bad) console.error(`stale: ${f} differs from what brand/icon/ makes`);
      console.error("Run `just icons` and commit the result.");
      process.exit(1);
    }
    console.error(`icons: no drift (${files.size} made files match brand/icon/)`);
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
