// Takes a new sample set into the product (`just samples <folder>`; brand/samples/README.md says
// what the folder holds). The folder is only read. In this repository it writes:
//
//   apps/site/src/static/samples/{grid,full}/<id>.webp   the pictures, at the sizes the app shows
//   apps/site/src/static/samples/small/<id>.webp         and smaller, for the site's home page
//   apps/site/src/static/samples/play/<id>.mp4           the loops picks.ts takes, as they are
//   brand/samples/manifest.json                          what is known of each picture
//
// The colors, the words, the labels, how far apart the pictures look and their order by that are read by the Mac's own
// core, headless, from a scratch library that is removed at the end: so the sample library finds
// what the app would find. scripts/samples.ts then writes everything the product reads.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium } from "@playwright/test";
import { PICKS } from "../brand/samples/picks.ts";
import { defaultArgs, Host, openPayload } from "../packages/api/conformance/adapters/stdio.ts";
import type { ImageText, Item } from "../packages/api/generated/types.gen.ts";
import {
  checkWords,
  LOOP_BYTES,
  MANIFEST_FILE,
  playsAtOnce,
  type Sample,
  webpParts,
} from "./samples.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CORE = join(ROOT, "native/.build/debug/squurl");
const PICTURES = join(ROOT, "apps/site/src/static/samples");

/** A card at Medium is about 260 points wide and at most 330: this many pixels on Retina. */
const GRID_WIDTH = 640;
/** The home page's small panels show a picture up to 170 points wide. The Mac app has no use for it. */
const SMALL_WIDTH = 320;
/** A smaller picture is soft when opened. */
const LEAST_LONG_SIDE = 1500;
/** The opened picture is the set's own file, untouched, up to this long a side and this many bytes. */
const COPY = { side: 2400, bytes: 400_000 };
/** A larger one is drawn again to fit the room it has in a large window, 1200 by 900 points, on Retina. */
const ROOM = { width: 2400, height: 1800 };
/** The start, the grid's first screen and three collections' covers need about this many. */
const LEAST_PICTURES = 40;

/** What this script reads of a record of the set's own manifest; anything else is left behind. */
interface Given {
  id: string;
  title: string;
  category: string;
  tags: string[];
  full: string;
  /** A loop's own file and its length in seconds; `full` is then the picture before it plays. */
  video?: string;
  seconds?: number;
}

function fail(problems: string[]): never {
  for (const p of problems) console.error(`samples: ${p}`);
  process.exit(1);
}

/** The loops picks.ts takes, as records of pictures, in the places of the stills they stand in for. */
function withLoops(folder: string, stills: Given[]): Given[] {
  const wanted = Object.entries(PICKS.loops);
  const file = join(folder, "loops.json");
  if (wanted.length === 0 || !existsSync(file)) return stills;
  const loops = JSON.parse(readFileSync(file, "utf8")) as (Given & { poster: string })[];
  const instead = new Map<string, Given>();
  for (const [id, still] of wanted) {
    const loop = loops.find((l) => l.id === id);
    if (loop) instead.set(still, { ...loop, full: loop.poster });
  }
  const without = [...instead].filter(([still]) => !stills.some((p) => p.id === still));
  return [...stills.map((p) => instead.get(p.id) ?? p), ...without.map(([, loop]) => loop)];
}

/** The set's records and how each picture was made, or what the folder lacks. */
function readSet(folder: string): { given: Given[]; made: Map<string, string>; tools: string[] } {
  const given = withLoops(
    folder,
    JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")) as Given[],
  );
  const lines = readFileSync(join(folder, "PROVENANCE-lines.md"), "utf8").split("\n");
  const problems: string[] = [];
  const made = new Map<string, string>();
  const tools: string[] = [];
  for (const line of lines) {
    const loop = /^\* .*\/loops\/([a-z0-9-]+)\.\w+`: ".*"\. (.+)$/.exec(line);
    if (loop) made.set(loop[1] as string, loop[2] as string);
    if (!line.startsWith("- ")) continue;
    const picture = /^- .*\/full\/([a-z0-9-]+)\.\w+`: ".*" \([^)]*\)\. (.+)$/.exec(line);
    if (picture) made.set(picture[1] as string, picture[2] as string);
    else tools.push(line.slice(2));
  }
  const seen = new Set<string>();
  for (const p of given) {
    const name = p.id ?? JSON.stringify(p).slice(0, 60);
    if (!/^[a-z0-9-]+$/.test(p.id ?? "")) problems.push(`${name}: an id is a-z, 0-9 and "-"`);
    if (seen.has(p.id)) problems.push(`${name}: two pictures have this id`);
    seen.add(p.id);
    for (const key of ["title", "category", "full"] as const)
      if (typeof p[key] !== "string" || !p[key]) problems.push(`${name}: no "${key}"`);
    if (!Array.isArray(p.tags)) problems.push(`${name}: no "tags"`);
    if (p.video !== undefined) problems.push(...loopProblems(folder, p));
    const how = made.get(p.id);
    if (!how) problems.push(`${name}: no line in PROVENANCE-lines.md`);
    else if (!how.endsWith("Original work, no third-party content."))
      problems.push(`${name}: its line does not end "Original work, no third-party content."`);
  }
  if (problems.length) fail(problems);
  return { given, made, tools };
}

/** What keeps a loop out: it has no length, is too heavy, or cannot play while it loads. */
function loopProblems(folder: string, { id, video, seconds }: Given): string[] {
  const bytes = readFileSync(join(folder, video as string));
  return [
    ...(seconds && seconds > 0 ? [] : [`${id}: no "seconds"`]),
    ...(bytes.length < LOOP_BYTES ? [] : [`${id}: over ${LOOP_BYTES / 1e6} MB`]),
    ...(playsAtOnce(bytes) ? [] : [`${id}: not an MP4 with its index before its pictures`]),
  ];
}

interface Encoded {
  width: number;
  height: number;
  small: Buffer;
  grid: Buffer;
  full: Buffer;
}

/**
 * The three files of a picture; what is drawn here is sRGB and carries no notes. `as` tells of a
 * long page at its full width, which may be longer than any other, or a loop's own picture, which
 * is as large as the loop.
 */
async function encode(
  browser: Browser,
  id: string,
  bytes: Buffer,
  as?: "long" | "loop",
): Promise<Encoded> {
  const page = await browser.newPage();
  const drawn = await page.evaluate(
    async ([data, smallWidth, gridWidth, room]) => {
      const blob = await (await fetch(`data:application/octet-stream;base64,${data}`)).blob();
      const { width, height } = await createImageBitmap(blob);
      const webp = async (w: number, h: number, quality: number) => {
        const picture = await createImageBitmap(blob, {
          resizeWidth: w,
          resizeHeight: h,
          resizeQuality: "high",
        });
        const canvas = new OffscreenCanvas(w, h);
        canvas.getContext("2d")?.drawImage(picture, 0, 0);
        const out = await canvas.convertToBlob({ type: "image/webp", quality });
        const bytes = new Uint8Array(await out.arrayBuffer());
        let binary = "";
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return btoa(binary);
      };
      const scale = Math.min(1, room.width / width, room.height / height);
      const w = Math.round(width * scale);
      const h = Math.round(height * scale);
      return {
        own: { width, height },
        redrawn: { width: w, height: h },
        full: await webp(w, h, 0.82),
        grid: await webp(gridWidth, Math.round((gridWidth * height) / width), 0.8),
        small: await webp(smallWidth, Math.round((smallWidth * height) / width), 0.8),
      };
    },
    [bytes.toString("base64"), SMALL_WIDTH, GRID_WIDTH, ROOM] as const,
  );
  await page.close();
  const { own, redrawn } = drawn;
  const side = Math.max(own.width, own.height);
  if (side < LEAST_LONG_SIDE && as !== "loop")
    fail([
      `${id}: ${own.width} by ${own.height}; its long side is under ${LEAST_LONG_SIDE} pixels`,
    ]);
  // Only its pixels: a file with a color profile or its maker's notes is drawn again too.
  const parts = webpParts(bytes);
  const plain = parts.length > 0 && parts.every((part) => /^(VP8.|ALPH)$/.test(part));
  const cards = {
    small: Buffer.from(drawn.small, "base64"),
    grid: Buffer.from(drawn.grid, "base64"),
  };
  if (as === "long" && !(plain && bytes.length <= COPY.bytes))
    fail([`${id}: its long page is over ${COPY.bytes / 1000} KB, or carries a profile or notes`]);
  return plain && (side <= COPY.side || as === "long") && bytes.length <= COPY.bytes
    ? { ...own, ...cards, full: bytes }
    : { ...redrawn, ...cards, full: Buffer.from(drawn.full, "base64") };
}

type Reading = Pick<Sample, "color" | "palette" | "text" | "labels" | "apart" | "place">;

/** What the Mac's core reads from each picture, and its distance to those before it. */
async function read(files: readonly string[]): Promise<Reading[]> {
  const scratch = mkdtempSync(join(tmpdir(), "squurl-samples-"));
  const host = new Host(CORE, defaultArgs(join(scratch, "Samples.squurllibrary")));
  let asked = 0;
  const ask = async <T>(command: string, params: object = {}): Promise<T> => {
    const request = { v: 1, id: `req_${++asked}`, command, params };
    const answer = await host.send("app", request, 120_000);
    if (answer.status !== "ok") throw new Error(`${command}: ${JSON.stringify(answer)}`);
    return answer.result as T;
  };
  try {
    await host.open("app", openPayload("app", {}), 60_000);
    const ids: string[] = [];
    for (const path of files) {
      const { outcomes } = await ask<{ outcomes: { status: string; id: string }[] }>("items.add", {
        inputs: [{ kind: "file", path }],
      });
      if (outcomes[0]?.status !== "added") throw new Error(`${path}: ${JSON.stringify(outcomes)}`);
      ids.push(outcomes[0].id);
    }
    while ((await ask<{ analysisPendingCount: number }>("library.info")).analysisPendingCount > 0)
      await new Promise((r) => setTimeout(r, 200));
    const walk = await ask<{ rows: [string][] }>("items.query", {
      sort: "by_likeness",
      limit: ids.length,
    });
    const places = new Map(walk.rows.map(([id], place) => [id, place]));
    const out: Reading[] = [];
    for (const [i, id] of ids.entries()) {
      const item = (await ask<{ items: Item[] }>("items.get", { ids: [id] })).items[0] as Item;
      if (!item.palette || item.color === undefined)
        throw new Error(`${files[i]}: the core read no colors from it`);
      const { texts } = await ask<{ texts: ImageText[] }>("items.imageText", { ids: [id] });
      // At most 200 an answer: a larger set would need asking by parts.
      const near = await ask<{ rows: [string][]; distances: number[] }>("items.similar", {
        id,
        limit: 200,
      });
      if (near.rows.length !== ids.length - 1) throw new Error("not every picture was compared");
      const to = new Map(near.rows.map(([other], n) => [other, near.distances[n] as number]));
      const [words] = texts;
      out.push({
        color: item.color,
        palette: item.palette,
        ...(words ? { text: words.text } : {}),
        labels: item.labels ?? [],
        apart: ids.slice(0, i).map((other) => Math.round((to.get(other) as number) * 1000) / 1000),
        place: places.get(id) as number,
      });
    }
    return out;
  } finally {
    await host.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}

const folder = resolve(process.argv[2] ?? fail(["usage: just samples <folder>"]));
const { given, made, tools } = readSet(folder);
const chosen = given.filter((p) => !PICKS.leaveOut.includes(p.id));
if (chosen.length < LEAST_PICTURES)
  fail([`${chosen.length} pictures, and the product needs at least ${LEAST_PICTURES}`]);

// Everything is made first, so that a set with a fault leaves the product as it was.
const encoded: Encoded[] = [];
const browser = await chromium.launch();
for (const p of chosen) {
  const long = join(folder, "long", `${p.id}.webp`);
  const as = existsSync(long) ? "long" : p.video ? "loop" : undefined;
  const file = as === "long" ? long : join(folder, p.full);
  encoded.push(await encode(browser, p.id, readFileSync(file), as));
}
await browser.close();

const staged = mkdtempSync(join(tmpdir(), "squurl-samples-"));
const files = chosen.map((p) => join(staged, `${p.id}.webp`));
let readings: Reading[];
try {
  for (const [i, file] of files.entries()) writeFileSync(file, (encoded[i] as Encoded).full);
  readings = await read(files);
} finally {
  rmSync(staged, { recursive: true, force: true });
}
const pictures = checkWords(
  chosen.map((p, i): Sample => {
    const { width, height } = encoded[i] as Encoded;
    return {
      id: p.id,
      title: p.title,
      category: p.category,
      tags: p.tags,
      width,
      height,
      ...(p.seconds ? { seconds: p.seconds } : {}),
      made: made.get(p.id) as string,
      ...(readings[i] as Reading),
    };
  }),
  tools,
);

const bytes = { small: 0, grid: 0, full: 0, play: 0 };
for (const size of ["small", "grid", "full"] as const) {
  rmSync(join(PICTURES, size), { recursive: true, force: true });
  mkdirSync(join(PICTURES, size), { recursive: true });
  chosen.forEach((p, i) => {
    const file = (encoded[i] as Encoded)[size];
    bytes[size] += file.length;
    writeFileSync(join(PICTURES, size, `${p.id}.webp`), file);
  });
}
rmSync(join(PICTURES, "play"), { recursive: true, force: true });
mkdirSync(join(PICTURES, "play"), { recursive: true });
const loops = chosen.filter((p) => p.video !== undefined);
for (const { id, video } of loops) {
  const file = readFileSync(join(folder, video as string));
  bytes.play += file.length;
  writeFileSync(join(PICTURES, "play", `${id}.mp4`), file);
}
writeFileSync(MANIFEST_FILE, `${JSON.stringify({ tools, pictures })}\n`);
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
console.log(
  `samples: took ${chosen.length} of ${given.length} pictures, ${mb(bytes.grid)} for the grid and ${mb(bytes.full)} opened; ${loops.length} of them loops, ${mb(bytes.play)}`,
);
