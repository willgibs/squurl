// Seeded fixtures: a believable library built from a seed, the same on every run.
import type { CollectionID, ItemID, ItemKind, PaletteEntry, TagID } from "@squurl/api/types";
import { type GivenBoard, type GivenPicture, seedBoards } from "./given-boards.ts";
import { rng, type UlidFactory } from "./ids.ts";
import type { ItemRow, Tables } from "./store.ts";

export interface FixtureOptions {
  seed: number;
  /** Items in the library. Default 200; the grid is exercised with 50,000. */
  items: number;
  /** The newest item's time; older items spread over the two years before it. */
  now: number;
}

const WORDS = (
  "quiet harbour poster study type grid kiln linen ochre signal dusk alpine render " +
  "folio motif archive bloom chrome dune ember fern glyph haze indigo jetty lumen moss"
).split(" ");
const ASPECTS: [number, number][] = [
  [1200, 1600],
  [1600, 1200],
  [1080, 1080],
  [1080, 1920],
  [1920, 1080],
  [900, 1350],
  [2400, 1000],
];
const KINDS: [ItemKind, number][] = [
  ["image", 0.72],
  ["gif", 0.05],
  ["video", 0.08],
  ["url", 0.08],
  ["post", 0.04],
  ["note", 0.03],
];
const COLLECTIONS = ["Typography", "Interiors", "Posters", "Swiss", "Color studies", "Motion"];
const TAGS = ["serif", "grain", "blue", "brutalist", "warm", "grid", "photo", "hand-drawn"];

export function seedLibrary(tables: Tables, ids: UlidFactory, options: FixtureOptions): void {
  if (options.items === 0) return; // an empty library, as the conformance scenarios expect
  const r = rng(options.seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const start = options.now - 2 * 365 * 86_400_000;

  const collections: CollectionID[] = [];
  COLLECTIONS.forEach((name, i) => {
    const at = start + i * 1000;
    const id = ids.make("col", at) as CollectionID;
    // The last collection nests inside the first, to exercise one level of nesting.
    const parentId = i === COLLECTIONS.length - 1 ? collections[0] : undefined;
    tables.collection.set(id, {
      id,
      name,
      ...(parentId ? { parentId } : {}),
      position: i + 1,
      createdAt: at,
      updatedAt: at,
      rev: 0,
    });
    collections.push(id);
  });
  const tags: TagID[] = TAGS.map((name, i) => {
    const id = ids.make("tag", start + i * 1000) as TagID;
    tables.tag.set(id, { id, name, createdAt: start + i * 1000, rev: 0 });
    return id;
  });

  const span = options.now - start;
  const links: ItemID[] = [];
  for (let i = 0; i < options.items; i++) {
    const at = Math.floor(start + (span * (i + 1)) / options.items);
    const id = ids.make("itm", at) as ItemID;
    let roll = r();
    let kind: ItemKind = "image";
    for (const [k, p] of KINDS) {
      if (roll < p) {
        kind = k;
        break;
      }
      roll -= p;
    }
    const [w, h] = pick(ASPECTS);
    const scale = 0.5 + r();
    const link = kind === "url" || kind === "post";
    if (kind === "url") links.push(id);
    tables.item.set(id, {
      id,
      kind,
      title: `${pick(WORDS)} ${pick(WORDS)}`,
      ...(kind === "url" || kind === "post"
        ? {
            url: `https://example.com/${i}`,
            sourceUrl: `https://example.com/${i}`,
            sourceTitle: `Example ${i}`,
          }
        : {}),
      ...(kind === "note" ? { note: `${pick(WORDS)} ${pick(WORDS)} ${pick(WORDS)}.` } : {}),
      // As the real core stores them: a note its 800 by 600 placeholder (it is answered as
      // having no size, noteText.ts), a link no size, since it makes no link previews.
      width: kind === "note" ? 800 : link ? 0 : Math.round(w * scale),
      height: kind === "note" ? 600 : link ? 0 : Math.round(h * scale),
      ...(kind === "video" ? { duration: Math.round(r() * 600) / 10 } : {}),
      ...(r() < 0.95 ? { color: Math.floor(r() * 0x1000000) } : {}),
      addedAt: at,
      updatedAt: at,
      viewCount: Math.floor(r() * r() * 40),
      ...(r() < 0.01 ? { hiddenAt: at + 1000 } : {}),
      // Trashed within the last ten days, so the thirty-day rule keeps the sample's trash.
      ...(r() < 0.02 ? { trashedAt: Math.max(at + 2000, options.now - 10 * 86_400_000) } : {}),
      contentKey: `seed:${options.seed}:${i}`,
      rev: 0,
    });
    if (r() < 0.4) {
      const col = pick(collections);
      tables.collection_item.set(`${col}/${id}`, {
        collectionId: col,
        itemId: id,
        position: i,
        addedAt: at,
        rev: 0,
      });
    }
    for (const tag of tags) {
      if (r() < 0.12) {
        tables.item_tag.set(`${id}/${tag}`, {
          itemId: id,
          tagId: tag,
          origin: r() < 0.7 ? "user" : "auto",
          ...(r() < 0.3 ? { confidence: Math.round(r() * 100) / 100 } : {}),
          addedAt: at,
          rev: 0,
        });
      }
    }
  }
  keptAsFiles(tables, links);
}

/**
 * The newest links become the saves kept as files that the real core makes, one of each, so the
 * stories show them: a PDF (its page drawn), a document with no preview, a video the Mac cannot
 * play (kept by its name, no picture) and a PDF whose file has left the library. The draws above
 * are untouched, so every other save stays as it was.
 */
function keptAsFiles(tables: Tables, links: ItemID[]): void {
  const files: [string, Partial<ItemRow>][] = [
    [
      "pdf",
      {
        kind: "file",
        mime: "application/pdf",
        width: 612,
        height: 792,
        color: 0xf2f1ee,
        byteSize: 873_412,
      },
    ],
    [
      "zip",
      {
        kind: "file",
        mime: "application/zip",
        width: 0,
        height: 0,
        ingest: "no_preview",
        byteSize: 41_906,
      },
    ],
    [
      "mkv",
      {
        kind: "video",
        mime: "video/x-matroska",
        width: 0,
        height: 0,
        ingest: "no_preview",
        byteSize: 48_213_004,
      },
    ],
    [
      "pdf",
      {
        kind: "file",
        mime: "application/pdf",
        width: 842,
        height: 595,
        color: 0xefeeea,
        originalGone: true,
        byteSize: 1_204_557,
      },
    ],
  ];
  links.reverse().forEach((id, n) => {
    const row = tables.item.get(id);
    const [ext, change] = files[n] ?? [];
    if (!row || !ext || !change) return;
    const { url: _url, color: _color, ...rest } = row;
    const name = (row.title ?? "file").replaceAll(" ", "-");
    tables.item.set(id, {
      ...rest,
      ...change,
      fileName: `${name}.${ext}`,
    } as ItemRow);
  });
}

/** One item of a library given whole (MockOptions.library): a picture with its own data. */
export interface GivenItem {
  /** Its picture file's name, which is how a given board names it. */
  file?: string;
  title: string;
  /** What its file is called on its owner's disk. */
  fileName?: string;
  /** Who made it, as its source names them. */
  author?: string;
  /** How long before the library opens it was added, in ms: the same however late that is. */
  age: number;
  width: number;
  height: number;
  /** A video's length. Absent: a still picture. */
  seconds?: number;
  sourceUrl?: string;
  sourceTitle?: string;
  /**
   * The app it is a screenshot of, in place of a source. Its file then has the name a Mac gives a
   * screenshot, with the time it was added.
   */
  screenshotOf?: string;
  /** Names of the collections it is in. */
  collections?: string[];
  /** Tag names, added by the user. */
  tags?: string[];
  /**
   * What stands in its place until it is drawn, as the core reckons it: the average of the whole
   * picture, or the tile of a clear ground. Absent: the strongest of its palette.
   */
  color?: number;
  /** Its palette, read from its own pixels; absent: the mock's rule makes one. */
  palette?: PaletteEntry[];
  /** The words in the picture, if any. */
  text?: string;
  /** The languages those words were read as (BCP 47), most text first. */
  languages?: string[];
  /** What the picture shows, in the Mac classifier's words. */
  labels?: string[];
}

/** A library given whole: collections in order (a parent before its children), then items. */
export interface GivenLibrary {
  collections: { name: string; parent?: string }[];
  items: GivenItem[];
  boards?: readonly GivenBoard[];
  /**
   * How far apart the pictures look, as the Swift core measured them (items.similar's distance):
   * for each item of `items`, its distance to every item before it. Absent: the mock compares
   * their palettes.
   */
  apart?: readonly (readonly number[])[];
  /**
   * The order `by_likeness` as the Swift core walked it: for each place the item's number in `items`.
   * Absent: the mock gathers pictures by color.
   */
  likeness?: readonly number[];
}

/** What the picture analysis starts from for a given item. */
export interface GivenReading {
  palette?: PaletteEntry[];
  text: string;
  languages: string[];
  labels: string[];
  /** Its measured distance to each other given item, where the library has them. */
  apart?: ReadonlyMap<ItemID, number>;
  /** Its place in the order `by_likeness`, where the library came with that. */
  likeness?: number;
}

/** What a Mac calls a screenshot taken then, by the clock on its wall. */
function screenshotName(at: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join("-");
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join(".");
  return `Screenshot ${day} at ${time}.png`;
}

/** Seeds a library given whole, oldest item first; returns what was read from each picture. */
export function seedGiven(
  tables: Tables,
  ids: UlidFactory,
  library: GivenLibrary,
  now: number,
): Map<ItemID, GivenReading> {
  const collections = new Map<string, CollectionID>();
  library.collections.forEach(({ name, parent }, i) => {
    const at = now - 365 * 86_400_000 + i * 1000;
    const id = ids.make("col", at) as CollectionID;
    const parentId = parent === undefined ? undefined : collections.get(parent);
    if (parent !== undefined && !parentId)
      throw new Error(`no collection "${parent}" before "${name}"`);
    tables.collection.set(id, {
      id,
      name,
      ...(parentId ? { parentId } : {}),
      position: i + 1,
      createdAt: at,
      updatedAt: at,
      rev: 0,
    });
    collections.set(name, id);
  });
  const tags = new Map<string, TagID>();
  const readings = new Map<ItemID, GivenReading>();
  const counts = new Map<CollectionID, number>();
  const pictures = new Map<string, GivenPicture>();
  const items = [...library.items].sort((a, b) => b.age - a.age);
  const idOf = new Map<GivenItem, ItemID>();
  items.forEach((item, i) => {
    const color = item.color ?? item.palette?.[0]?.color;
    const at = now - item.age;
    const id = ids.make("itm", at) as ItemID;
    idOf.set(item, id);
    const twin = item.file !== undefined && pictures.has(item.file);
    if (item.file) pictures.set(item.file, { id, width: item.width, height: item.height });
    tables.item.set(id, {
      id,
      ...(item.seconds
        ? { kind: "video", mime: "video/mp4", duration: item.seconds }
        : { kind: "image" }),
      title: item.title,
      ...(item.fileName ? { fileName: item.fileName } : {}),
      ...(item.author ? { author: item.author } : {}),
      ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
      ...(item.sourceTitle ? { sourceTitle: item.sourceTitle } : {}),
      ...(item.screenshotOf
        ? { sourceTitle: item.screenshotOf, fileName: screenshotName(new Date(at)) }
        : {}),
      width: item.width,
      height: item.height,
      ...(color === undefined ? {} : { color }),
      addedAt: at,
      updatedAt: at,
      viewCount: 0,
      // The same picture is the same content in another library, but no twin of itself in one.
      contentKey: twin ? `given:${i}` : `given:${item.file ?? i}`,
      rev: 0,
    });
    for (const name of item.collections ?? []) {
      const col = collections.get(name);
      if (!col) throw new Error(`no collection "${name}"`);
      const position = (counts.get(col) ?? 0) + 1;
      counts.set(col, position);
      tables.collection_item.set(`${col}/${id}`, {
        collectionId: col,
        itemId: id,
        position,
        addedAt: at,
        rev: 0,
      });
    }
    for (const name of item.tags ?? []) {
      let tag = tags.get(name);
      if (!tag) {
        tag = ids.make("tag", at) as TagID;
        tables.tag.set(tag, { id: tag, name, createdAt: at, rev: 0 });
        tags.set(name, tag);
      }
      tables.item_tag.set(`${id}/${tag}`, {
        itemId: id,
        tagId: tag,
        origin: "user",
        addedAt: at,
        rev: 0,
      });
    }
    readings.set(id, {
      ...(item.palette ? { palette: item.palette } : {}),
      text: item.text ?? "",
      languages: item.languages ?? [],
      labels: item.labels ?? [],
    });
  });
  if (library.apart) {
    const apart = measured(library.items, library.apart, idOf);
    for (const [id, reading] of readings) reading.apart = apart.get(id) as Map<ItemID, number>;
  }
  library.likeness?.forEach((at, place) => {
    const reading = readings.get(idOf.get(library.items[at] as GivenItem) as ItemID);
    if (!reading) throw new Error(`no item ${at} for the order by likeness`);
    reading.likeness = place;
  });
  seedBoards(tables, ids, library.boards ?? [], pictures, now);
  return readings;
}

/** Each item's distance to every other, both ways round, from the half that `apart` holds. */
function measured(
  items: readonly GivenItem[],
  apart: readonly (readonly number[])[],
  idOf: ReadonlyMap<GivenItem, ItemID>,
): Map<ItemID, Map<ItemID, number>> {
  const ids = items.map((item) => idOf.get(item) as ItemID);
  const out = new Map(ids.map((id) => [id, new Map<ItemID, number>()]));
  if (apart.length !== items.length || apart.some((row, i) => row.length !== i))
    throw new Error("the given distances are not one for each pair of items");
  ids.forEach((a, i) => {
    ids.slice(0, i).forEach((b, j) => {
      const distance = apart[i]?.[j] as number;
      out.get(a)?.set(b, distance);
      out.get(b)?.set(a, distance);
    });
  });
  return out;
}
