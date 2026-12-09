// Writes the live demo's sample library (src/client/sample-library.json) and the samples block of
// brand/PROVENANCE.md from brand/samples/manifest.json, the record of the public-domain museum
// works the demo shows. The pictures themselves are committed under src/static/samples/; fetching
// and encoding them happen outside this repository. Run again whenever the manifest changes:
//
//   pnpm --filter @squurl/site samples
//
// The site's tests fail when either file says something other than what this script writes.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface SamplePicture {
  id: string;
  museum: string;
  files: { grid: string; full: string };
  title: string;
  maker?: string;
  date?: string | null;
  page: string;
  credit?: string | null;
  licence: { field: string; value: string | boolean };
  read: string;
  width: number;
  height: number;
  /**
   * Where the committed files were trimmed from the original to the object's edge, in the
   * original's pixels. Only the encoder reads it: the record that lets the trim be made again.
   */
  crop?: { x: number; y: number; width: number; height: number };
  theme: string;
  medium?: string | null;
  classification?: string | null;
  palette: { color: string; share: number }[];
  text?: string;
}

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const MANIFEST_FILE = `${ROOT}brand/samples/manifest.json`;
export const PROVENANCE_FILE = `${ROOT}brand/PROVENANCE.md`;
export const LIBRARY_FILE = `${ROOT}apps/site/src/client/sample-library.json`;
const BEGIN = "<!-- samples:begin -->";
const END = "<!-- samples:end -->";

/** The demo's collections in order, each with the theme it holds; "Tilework" sits in "Pattern". */
const COLLECTIONS: { name: string; theme: string; parent?: string }[] = [
  { name: "Type & lettering", theme: "letters" },
  { name: "Posters", theme: "posters" },
  { name: "Pattern", theme: "pattern" },
  { name: "Tilework", theme: "geometry", parent: "Pattern" },
  { name: "Woodblock prints", theme: "woodblock" },
  { name: "Ceramics & glass", theme: "ceramics-glass" },
  { name: "Objects", theme: "objects" },
  { name: "Botanical", theme: "botanical" },
  { name: "Buildings", theme: "architecture" },
  { name: "Bindings", theme: "books" },
  { name: "Dress", theme: "dress" },
];

/**
 * Pictures kept off the demo's first frame and its collections' covers, where a scan's edge or a
 * mark would show: each is dated as the oldest of its collection, or of the Inbox when unfiled.
 */
export const KEPT_BACK: readonly string[] = [
  "met-813076",
  "met-267087",
  "met-824488",
  "cma-445581",
  "met-854659",
  "met-448906",
];

/** Words in a medium or classification, and the tag each gives; the first three distinct win. */
const TAGS: [words: string[], tag: string][] = [
  [["woodblock"], "woodblock"],
  [["woodcut"], "woodcut"],
  [["lithograph"], "lithograph"],
  [["engraving"], "engraving"],
  [["etching"], "etching"],
  [["watercolor"], "watercolor"],
  [["gouache"], "gouache"],
  [["canvas", "painting"], "painting"],
  [["drawing"], "drawing"],
  [["photograph", "albumen", "cyanotype"], "photograph"],
  [["poster"], "poster"],
  [["calligraphy"], "calligraphy"],
  [["book", "bound volume", "codices"], "book"],
  [["wallpaper"], "wallpaper"],
  [["silk"], "silk"],
  [["cotton"], "cotton"],
  [["linen"], "linen"],
  [["wool"], "wool"],
  [["embroidery"], "embroidery"],
  [["textile", "weave", "twill", "satin"], "textile"],
  [["glass"], "glass"],
  [["porcelain"], "porcelain"],
  [["stoneware"], "stoneware"],
  [["earthenware"], "earthenware"],
  [["tile"], "tile"],
  [["silver"], "silver"],
  [["gold", "gilt", "gilding"], "gold"],
  [["enamel"], "enamel"],
];

/** The mock clock's start (core-mock library.ts); the pictures were added in the 90 days before. */
const NOW = Date.UTC(2026, 10, 13, 9, 0, 0);
const DAY = 86_400_000;

/** A small fixed-seed generator (mulberry32), so the library is the same on every run. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The museum's title, cut at the last space at or before 80 characters, with "…" added. */
export function cutTitle(title: string): string {
  if (title.length <= 80) return title;
  const at = title.lastIndexOf(" ", 80);
  // With no space to cut at, never between the two halves of one character.
  const end = at > 0 ? at : /[\uD800-\uDBFF]/.test(title.charAt(79)) ? 79 : 80;
  return `${title.slice(0, end).trimEnd()}…`;
}

function tagsOf(p: SamplePicture): string[] {
  const words = `${p.medium ?? ""} ${p.classification ?? ""}`.toLowerCase();
  const tags: string[] = [];
  for (const [keys, tag] of TAGS) {
    if (tags.length === 3) break;
    if (!tags.includes(tag) && keys.some((k) => new RegExp(`\\b${k}`).test(words))) tags.push(tag);
  }
  return tags;
}

/** The demo's library: what MockOptions.library takes, each item also naming its picture. */
export function buildLibrary(pictures: SamplePicture[]) {
  const r = random(2026_12_08);
  const shuffled = pictures
    .map((p) => ({ p, key: r() }))
    .sort((a, b) => a.key - b.key)
    .map(({ p }) => p);
  const filed = (p: SamplePicture) => COLLECTIONS.some((c) => c.theme === p.theme);
  // The unfiled (the Inbox) take the newest dates, so the Inbox shows the newest saves.
  const order = [...shuffled.filter(filed), ...shuffled.filter((p) => !filed(p))];
  const times = order.map(() => Math.floor(NOW - 90 * DAY + r() * 90 * DAY)).sort((a, b) => a - b);
  // A picture kept back takes the oldest date of its collection (or of the Inbox); the newer
  // ones each move one date up, so their order holds.
  const group = (p: SamplePicture) => COLLECTIONS.find((c) => c.theme === p.theme)?.name ?? "";
  for (const id of KEPT_BACK) {
    const at = order.findIndex((p) => p.id === id);
    if (at < 0) continue;
    const kin = order
      .map((_, i) => i)
      .filter((i) => group(order[i] as SamplePicture) === group(order[at] as SamplePicture))
      .sort((x, y) => (times[y] as number) - (times[x] as number));
    const dates = kin.map((i) => times[i] as number);
    [...kin.filter((i) => i !== at), at].forEach((i, k) => {
      times[i] = dates[k] as number;
    });
  }
  const items = order.map((p, i) => {
    const collection = COLLECTIONS.find((c) => c.theme === p.theme);
    const tags = tagsOf(p);
    return {
      file: p.id,
      title: cutTitle(p.title),
      ...(p.maker ? { author: p.maker.slice(0, 200) } : {}),
      addedAt: times[i] as number,
      width: p.width,
      height: p.height,
      sourceUrl: p.page,
      sourceTitle: p.museum,
      ...(collection ? { collections: [collection.name] } : {}),
      ...(tags.length ? { tags } : {}),
      palette: p.palette.map(({ color, share }) => ({
        color: Number.parseInt(color.slice(1), 16),
        share,
      })),
      ...(p.text ? { text: p.text } : {}),
    };
  });
  return {
    collections: COLLECTIONS.map(({ name, parent }) => (parent ? { name, parent } : { name })),
    items,
  };
}

/** One line per picture, in the form of PROVENANCE.md's other lines. */
export function provenanceLines(pictures: SamplePicture[]): string[] {
  const dir = "apps/site/src/static/";
  return pictures.map((p) => {
    const who = [p.title, p.maker, p.date].filter(Boolean).join(", ");
    const where = [p.museum, p.credit].filter(Boolean).join(", ");
    const trimmed = p.crop ? " Trimmed to the object's edge." : "";
    return `- \`${dir}${p.files.grid}\`, \`${dir}${p.files.full}\`: ${who}. ${where}.${trimmed} Public domain (${p.licence.field}: ${p.licence.value}, read ${p.read}): ${p.page}`;
  });
}

/** PROVENANCE.md with its samples block written from the manifest. */
export function withSamplesBlock(markdown: string, pictures: SamplePicture[]): string {
  const start = markdown.indexOf(BEGIN);
  const end = markdown.indexOf(END);
  if (start < 0 || end < start) throw new Error(`PROVENANCE.md has no ${BEGIN} … ${END} block`);
  const block = [BEGIN, ...provenanceLines(pictures), END].join("\n");
  return markdown.slice(0, start) + block + markdown.slice(end + END.length);
}

/** Control and invisible characters (direction overrides, zero widths); `text` may break lines. */
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

/** Throws when a museum's words could hide something or break PROVENANCE's one line per picture. */
export function checkWords(pictures: SamplePicture[]): SamplePicture[] {
  for (const p of pictures) {
    const words = [p.title, p.maker, p.date, p.credit, p.medium, p.classification, p.page];
    for (const value of [...words, p.text?.replaceAll("\n", " ")]) {
      if (value && (HIDDEN.test(value) || value.includes("<!--")))
        throw new Error(`${p.id}: a hidden character or a comment in ${JSON.stringify(value)}`);
    }
  }
  return pictures;
}

export function readManifest(): SamplePicture[] {
  return checkWords(
    (JSON.parse(readFileSync(MANIFEST_FILE, "utf8")) as { pictures: SamplePicture[] }).pictures,
  );
}

export function libraryJson(pictures: SamplePicture[]): string {
  return `${JSON.stringify(buildLibrary(pictures))}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pictures = readManifest();
  writeFileSync(LIBRARY_FILE, libraryJson(pictures));
  // In the repository's own JSON style, so `just lint` passes on it as written.
  spawnSync("pnpm", ["exec", "biome", "format", "--write", LIBRARY_FILE, MANIFEST_FILE], {
    cwd: ROOT,
    stdio: "inherit",
  });
  writeFileSync(PROVENANCE_FILE, withSamplesBlock(readFileSync(PROVENANCE_FILE, "utf8"), pictures));
  console.log(`wrote ${pictures.length} pictures to the demo's library and PROVENANCE.md`);
}
