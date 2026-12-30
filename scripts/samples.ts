// Writes what the product reads of its sample library from the set's record and our arrangement of
// it (brand/samples/manifest.json and picks.ts), and says what in them does not fit together:
//
//   packages/core-mock/src/sample/library.json   the Mac app's sample library and the site's demo
//   apps/site/src/content/samples.json           what the site's home page looks for in it
//   brand/PROVENANCE.md                          its samples block, one line for each picture
//
// `just samples` runs it, after scripts/new-samples.ts when it is given a new set. A test fails
// when a file here says something other than what this writes.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PICKS, type Picks } from "../brand/samples/picks.ts";
import type { PaletteEntry } from "../packages/api/generated/types.gen.ts";
import type { GivenItem, GivenLibrary } from "../packages/core-mock/src/fixtures.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const MANIFEST_FILE = `${ROOT}brand/samples/manifest.json`;
export const LIBRARY_FILE = `${ROOT}packages/core-mock/src/sample/library.json`;
export const HOME_FILE = `${ROOT}apps/site/src/content/samples.json`;
export const PROVENANCE_FILE = `${ROOT}brand/PROVENANCE.md`;
/** Where the pictures are, as PROVENANCE.md names them. */
const PICTURES = "apps/site/src/static/samples";
const BEGIN = "<!-- samples:begin -->";
const END = "<!-- samples:end -->";

/** One picture of the set: its own words, and what the Mac's core read from its pixels. */
export interface Sample {
  id: string;
  title: string;
  category: string;
  tags: string[];
  /** The size of the opened picture. */
  width: number;
  height: number;
  /** A loop's length: the picture is then the one it shows before it plays. */
  seconds?: number;
  /** Its line of provenance, after its name. */
  made: string;
  /** What stands in its place until it is drawn: its average, or the tile of a clear ground. */
  color: number;
  palette: PaletteEntry[];
  text?: string;
  labels: string[];
  /** How far apart it and each picture before it in the record look (items.similar). */
  apart: number[];
  /** Its place on the walk through all of them by how they look (`by_likeness`), from 0. */
  place: number;
}

export interface Manifest {
  /** What the set was made with, in the words of its provenance. */
  tools: string[];
  pictures: Sample[];
}

const DAY = 86_400_000;
/** The newest was added yesterday or today, the oldest inside the last ninety days. */
const NEWEST = 0.8 * DAY;
const SPAN = 88 * DAY;
/** Pictures that show the same thing stand at least this many places apart. */
export const APART = 8;
/** A collection with fewer looks unfinished. */
export const LEAST_IN_COLLECTION = 6;
const TAGS_MOST = 4;
/** From one screenshot of a run to the next. */
const BETWEEN_SHOTS = 41_000;

/** Control and invisible characters (direction overrides, zero widths); `text` may break lines. */
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
/** What would tell of a person or a machine. */
const PRIVATE = /\/(Users|home)\/|[\w.+-]+@[\w-]+\.\w+/;

/** Throws when a set's words hide something, name a person or a machine, or break a line. */
export function checkWords(pictures: Sample[], tools: string[] = []): Sample[] {
  const check = (whose: string, words: string[]) => {
    for (const value of words)
      if (HIDDEN.test(value) || PRIVATE.test(value) || value.includes("<!--"))
        throw new Error(
          `${whose}: a hidden character, a comment, an address or a path in ${JSON.stringify(value)}`,
        );
  };
  for (const p of pictures)
    check(p.id, [p.title, p.category, p.made, ...p.tags, (p.text ?? "").replaceAll("\n", " ")]);
  check("tools", tools);
  return pictures;
}

export function readManifest(): Manifest {
  const manifest = JSON.parse(readFileSync(MANIFEST_FILE, "utf8")) as Manifest;
  checkWords(manifest.pictures, manifest.tools);
  return manifest;
}

/** The names of a WebP file's parts, in order; none when it is no WebP file. */
export function webpParts(bytes: Buffer): string[] {
  const parts: string[] = [];
  if (bytes.toString("latin1", 8, 12) !== "WEBP") return parts;
  for (let at = 12; at + 8 <= bytes.length; ) {
    parts.push(bytes.toString("latin1", at, at + 4));
    const length = bytes.readUInt32LE(at + 4);
    at += 8 + length + (length % 2);
  }
  return parts;
}

/** The most a loop may weigh: it is in the app's download, and in git. */
export const LOOP_BYTES = 1_500_000;

/** Whether an MP4 says what it holds before its pictures, so that it plays while it still loads. */
export function playsAtOnce(bytes: Buffer): boolean {
  if (bytes.toString("latin1", 4, 8) !== "ftyp") return false;
  for (let at = 0; at + 8 <= bytes.length; ) {
    const part = bytes.toString("latin1", at + 4, at + 8);
    if (part === "moov" || part === "mdat") return part === "moov";
    const length = bytes.readUInt32BE(at);
    if (length < 8) return false;
    at += length;
  }
  return false;
}

/** How far apart two of the record's pictures look. */
function distances(pictures: readonly Sample[]): (a: string, b: string) => number {
  const at = new Map(pictures.map((p, i) => [p.id, i]));
  return (a, b) => {
    const [i, j] = [at.get(a) as number, at.get(b) as number];
    return i === j ? 0 : (pictures[Math.max(i, j)]?.apart[Math.min(i, j)] as number);
  };
}

/** The set arranged: everything a new set does not have is left out, and said in `notes`. */
export interface Arranged {
  /** Newest first. */
  order: string[];
  library: GivenLibrary;
  home: Picks["home"];
  /** What a person should look at: names the set does not have, thin collections, neighbors. */
  notes: string[];
}

/**
 * Newest first: the pictures `picks` names, then the others, each as unlike the six before it as
 * can be.
 */
function orderOf(pictures: readonly Sample[], picks: Picks): string[] {
  const apart = distances(pictures);
  const order = picks.order.filter((id) => pictures.some((p) => p.id === id));
  const rest = pictures.map((p) => p.id).filter((id) => !order.includes(id));
  const related = (a: string, b: string) =>
    picks.related.some((group) => group.includes(a) && group.includes(b));
  while (rest.length > 0) {
    const last = order.slice(-6);
    const near = order.slice(1 - APART);
    const unlike = (id: string) =>
      Math.min(2, ...last.map((other) => apart(id, other))) -
      (near.some((other) => related(id, other)) ? 2 : 0);
    const next = rest.reduce((best, id) => (unlike(id) > unlike(best) ? id : best));
    order.push(next);
    rest.splice(rest.indexOf(next), 1);
  }
  return order;
}

export function arrange(pictures: readonly Sample[], picks: Picks = PICKS): Arranged {
  const notes: string[] = [];
  const byID = new Map(pictures.map((p) => [p.id, p]));
  const here = (id: string) => byID.has(id);
  const order = orderOf(pictures, picks);

  const named = new Set([
    ...picks.order,
    ...picks.related.flat(),
    ...picks.collections.flatMap((c) => c.also ?? []),
    ...picks.inbox,
    ...Object.keys(picks.loops),
    ...Object.keys(picks.fix),
    ...picks.screenshots.flatMap((run) => run.pictures),
    ...Object.values(picks.makers).flat(),
    ...picks.boards.flatMap((b) => b.blocks.flatMap((block) => block.pictures)),
    picks.home.picture,
    ...picks.home.beside,
    picks.readme.open,
  ]);
  const gone = [...named].filter((id) => !here(id));
  if (gone.length > 0)
    notes.push(`picks.ts names pictures the set does not have: ${gone.join(" ")}`);
  const unplaced = order.filter((id) => !picks.order.includes(id));
  if (unplaced.length > 0)
    notes.push(`not in the order of picks.ts, so placed after it: ${unplaced.join(" ")}`);
  for (const group of picks.related) {
    const at = group.filter(here).map((id) => order.indexOf(id));
    const near = at.some((a, i) => at.slice(0, i).some((b) => Math.abs(a - b) < APART));
    if (near) notes.push(`${group.join(" and ")} stand under ${APART} places apart`);
  }

  // A collection's own pictures, in the order of the library.
  const collections = picks.collections
    .map((c) => ({
      ...c,
      ids: order.filter(
        (id) =>
          !picks.inbox.includes(id) &&
          (c.categories?.includes(byID.get(id)?.category ?? "") || c.also?.includes(id)),
      ),
    }))
    .filter((c) => c.ids.length > 0);
  for (const c of collections)
    if (c.ids.length < LEAST_IN_COLLECTION)
      notes.push(`${c.name} holds ${c.ids.length} pictures, under ${LEAST_IN_COLLECTION}`);
  const filed = new Set([...picks.inbox, ...collections.flatMap((c) => c.ids)]);
  const loose = order.filter((id) => !filed.has(id));
  if (loose.length > 0)
    notes.push(`in the Inbox, their category in no collection: ${loose.join(" ")}`);

  // A tag one picture has says nothing a search for its title does not.
  const tagsOf = (p: Sample) => picks.fix[p.id]?.tags ?? p.tags;
  const uses = new Map<string, number>();
  for (const p of pictures) for (const t of tagsOf(p)) uses.set(t, (uses.get(t) ?? 0) + 1);

  const last = Math.max(1, order.length - 1);
  // A run of screenshots was taken within some minutes, the last of them where the order has it.
  const shots = new Map(
    picks.screenshots.flatMap(({ app, pictures: ids }) =>
      ids.filter(here).map((id, i, run) => [id, { app, run, before: run.length - 1 - i }] as const),
    ),
  );
  const ageAt = (i: number) =>
    // Evenly over the days, at no even hours.
    Math.round(NEWEST + (SPAN * i) / last) + ((i * 7919) % 7200) * 1000;
  const makerOf = (id: string) =>
    Object.entries(picks.makers).find(([, ids]) => ids.includes(id))?.[0];
  const items = order.map((id, i): GivenItem => {
    const p = byID.get(id) as Sample;
    const shot = shots.get(id);
    const maker = makerOf(id);
    const fix = picks.fix[id];
    const text = fix?.text ?? p.text;
    const inside = collections.filter((c) => c.ids.includes(id)).map((c) => c.name);
    const tags = tagsOf(p).filter((t) => (uses.get(t) as number) > 1);
    return {
      file: id,
      title: fix?.title ?? p.title,
      ...(maker ? { author: maker } : {}),
      age: shot
        ? ageAt(order.indexOf(shot.run.at(-1) as string)) + shot.before * BETWEEN_SHOTS
        : ageAt(i),
      width: p.width,
      height: p.height,
      ...(p.seconds ? { seconds: p.seconds } : {}),
      // An address of its own, by which the app knows its file, and one that never leads nowhere:
      // a page for each picture would be gone with the next set. A screenshot has none: the app
      // knows it by its file's name.
      ...(shot
        ? { screenshotOf: shot.app }
        : { sourceUrl: `https://squurl.com/#${id}`, sourceTitle: "Squurl sample library" }),
      ...(inside.length > 0 ? { collections: inside } : {}),
      ...(tags.length > 0 ? { tags: tags.slice(0, TAGS_MOST) } : {}),
      color: p.color,
      palette: p.palette,
      // The set's words are English. From three of them the Mac guesses Turkish as often.
      ...(text ? { text, languages: ["en"] } : {}),
      ...(p.labels.length > 0 ? { labels: p.labels } : {}),
    };
  });
  items.reverse();

  const boards = picks.boards
    .map((b) => ({
      ...b,
      blocks: b.blocks
        .map((block) => ({ ...block, pictures: block.pictures.filter(here) }))
        .filter((block) => block.pictures.length > 0),
    }))
    .filter((b) => b.blocks.flatMap((block) => block.pictures).length > 2);

  const apart = distances(pictures);
  const files = items.map((item) => item.file as string);
  return {
    order,
    library: {
      collections: collections.map((c) => ({
        name: c.name,
        ...(c.in && collections.some((other) => other.name === c.in) ? { parent: c.in } : {}),
      })),
      items,
      boards,
      apart: files.map((a, i) => files.slice(0, i).map((b) => apart(a, b))),
      likeness: files
        .map((file, i) => ({ i, place: (byID.get(file) as Sample).place }))
        .sort((a, b) => a.place - b.place)
        .map(({ i }) => i),
    },
    home: homeOf(picks.home, order),
    notes,
  };
}

/** The home page's pictures, those the set does not have replaced by the newest not shown there. */
function homeOf(home: Picks["home"], order: readonly string[]): Picks["home"] {
  const picture = order.find((id) => id === home.picture) ?? (order[0] as string);
  const spare = order.filter((id) => id !== picture && !home.beside.includes(id));
  const beside = home.beside.map((id) => (order.includes(id) ? id : (spare.shift() as string)));
  return { ...home, picture, beside };
}

/** One line for each picture, in the form of PROVENANCE.md's others, then what made them. */
export function provenanceLines({ pictures, tools }: Manifest, picks: Picks = PICKS): string[] {
  return [
    ...pictures.map((p) => {
      const title = picks.fix[p.id]?.title ?? p.title;
      const loop = p.seconds ? `\`${PICTURES}/play/${p.id}.mp4\`, ` : "";
      return `- ${loop}\`${PICTURES}/small/${p.id}.webp\`, \`${PICTURES}/grid/${p.id}.webp\`, \`${PICTURES}/full/${p.id}.webp\`: "${title}" (${p.category}). ${p.made}`;
    }),
    ...tools.map((line) => `- ${line}`),
  ];
}

/** PROVENANCE.md with its samples block written from the record. */
export function withSamplesBlock(markdown: string, manifest: Manifest): string {
  const start = markdown.indexOf(BEGIN);
  const end = markdown.indexOf(END);
  if (start < 0 || end < start) throw new Error(`PROVENANCE.md has no ${BEGIN} … ${END} block`);
  const block = [BEGIN, ...provenanceLines(manifest), END].join("\n");
  return markdown.slice(0, start) + block + markdown.slice(end + END.length);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = readManifest();
  const { library, home, notes } = arrange(manifest.pictures);
  writeFileSync(LIBRARY_FILE, `${JSON.stringify(library)}\n`);
  writeFileSync(HOME_FILE, `${JSON.stringify(home)}\n`);
  // In the repository's own JSON style, so `just lint` passes on them as written.
  const files = [LIBRARY_FILE, HOME_FILE, MANIFEST_FILE];
  const styled = spawnSync("pnpm", ["exec", "biome", "format", "--write", ...files], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (styled.status !== 0) process.exit(1);
  writeFileSync(PROVENANCE_FILE, withSamplesBlock(readFileSync(PROVENANCE_FILE, "utf8"), manifest));
  const boards = library.boards?.length ?? 0;
  console.log(
    `samples: ${library.items.length} pictures, ${library.collections.length} collections, ${boards} boards`,
  );
  for (const note of notes) console.warn(`samples: look at this: ${note}`);
}
