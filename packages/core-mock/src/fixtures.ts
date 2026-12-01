// Seeded fixtures: a believable library built from a seed, the same on every run.
import type { CollectionID, ItemID, ItemKind, TagID } from "@squurl/api/types";
import { rng, type UlidFactory } from "./ids.ts";
import type { Tables } from "./store.ts";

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
const COLLECTIONS = ["Typography", "Interiors", "Posters", "Swiss", "Colour studies", "Motion"];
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
      width: kind === "note" ? 800 : Math.round(w * scale),
      height: kind === "note" ? 600 : Math.round(h * scale),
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
}
