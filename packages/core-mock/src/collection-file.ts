// A collection saved as one file, in the mock core (packages/api README, "A collection as one file"). The
// mock writes and reads no disk: a file is its `squurl.json` and what its entries are pictures of. What
// is wrong with a real one's bytes is the Swift core's to say (native/Sources/SquurlCore/CollectionFiles).
import { LanguageTag } from "@squurl/api";
import type { ParamsOf, ResultOf } from "@squurl/api/commands";
import { descriptionWords, holdsAddress } from "@squurl/api/description-words";
import {
  COLLECTION_FILE_ITEMS_MAX,
  DESCRIPTION_MAX,
  DETAIL_WORDS_MAX,
  DETAILS_MAX,
  DETAILS_WORDS_MAX,
} from "@squurl/api/limits";
import type {
  CollectionFileLeftOut,
  CollectionID,
  DetailPlace,
  ItemID,
  MoveSameName,
} from "@squurl/api/types";
import { descriptionView } from "./descriptions.ts";
import { detailsOf } from "./details.ts";
import type { MockLibrary } from "./library.ts";
import { type CollectionRow, type ItemRow, MockError } from "./store.ts";

/** The newest format that is read. */
const FORMAT = 2;

/** One on the mock's disk, as `given-folders.ts` describes it. */
export interface MockCollectionFile {
  /** `squurl.json` without its first two fields. */
  record: Record<string, unknown>;
  /** What the oldest reader is that opens it; 1. */
  reads?: number;
  /** Its entries by name: a picture of one color, or a text, which is no picture. */
  entries: Readonly<Record<string, { color?: string; text?: string }>>;
  /** Its end is missing. */
  cut?: boolean;
}

export interface SavedDetail {
  place: DetailPlace;
  words?: string;
}

/** What its picture shows, and who wrote that: the sender, or an agent of theirs. */
export interface SavedDescription {
  words: string;
  by: "person" | "agent";
  app?: string;
  language?: string;
}

/** An item of an opened file. */
export interface SavedItem {
  kind: "file" | "link" | "note";
  /** What duplicate detection compares (`ItemRow.contentKey`). */
  key: string;
  /** Of a picture that came out of this mock's own library: what its bytes would say. */
  facts?: Partial<ItemRow>;
  name: string;
  url?: string;
  text?: string;
  title?: string;
  note?: string;
  author?: string;
  source?: string;
  sourceTitle?: string;
  tags: string[];
  /** The collections it is in: 0 for the collection itself, n for the nth inside it. */
  in: number[];
  details: SavedDetail[];
  description?: SavedDescription;
}

export interface SavedCollection {
  name: string;
  color?: string;
  cover?: number;
  inside: { name: string; color?: string; cover?: number }[];
  items: SavedItem[];
  other: number;
  unreadable: number;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown, most: number): string | undefined =>
  typeof v === "string" ? [...v.trim()].slice(0, most).join("") || undefined : undefined;
const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const address = (v: unknown): string | undefined =>
  typeof v === "string" && /^https?:\/\/[^/?#@\s]+([/?#]\S*)?$/.test(v) ? v : undefined;

/** Reads one, or says why it cannot be opened. */
export function readSaved(file: MockCollectionFile | undefined): SavedCollection {
  const refuse = (reason: string, message: string) => new MockError("INVALID", message, { reason });
  if (!file) throw refuse("not_a_collection", "This is no collection saved as a file.");
  if ((file.reads ?? 1) > FORMAT)
    throw refuse("newer_format", "This file was made by a newer Squurl. Update Squurl to open it.");
  if (file.cut || !Array.isArray(file.record.items))
    throw refuse("damaged", "Part of this file is missing.");
  if (file.record.items.length > COLLECTION_FILE_ITEMS_MAX)
    throw refuse("too_large", "This file holds more than Squurl opens.");
  const { record } = file;
  const inside = list(record.inside).filter(isObject);
  const saved: SavedCollection = {
    name: text(record.name, 200) ?? "Collection",
    ...(isColor(record.color) ? { color: record.color } : {}),
    inside: inside.map((c) => ({
      name: text(c.name, 200) ?? "Collection",
      ...(isColor(c.color) ? { color: c.color } : {}),
    })),
    items: [],
    other: 0,
    unreadable: 0,
  };
  const used = new Set<string>();
  /** Where each of the file's items stands among those that can be read. */
  const places = new Map<number, number>();
  for (const [at, row] of file.record.items.entries()) {
    const item = isObject(row) ? readItem(row, file, used, saved.inside.length) : undefined;
    if (item === "other") saved.other++;
    else if (!item) saved.unreadable++;
    else {
      places.set(at, saved.items.length);
      saved.items.push(item);
    }
  }
  const cover = places.get(record.cover as number);
  if (cover !== undefined) saved.cover = cover;
  for (const [n, c] of inside.entries()) {
    const cover = places.get(c.cover as number);
    const target = saved.inside[n];
    if (cover !== undefined && target) target.cover = cover;
  }
  return saved;
}

function readItem(
  row: Record<string, unknown>,
  file: MockCollectionFile,
  used: Set<string>,
  inside: number,
): SavedItem | "other" | undefined {
  const within = list(row.in ?? [0]).filter(
    (n): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= inside,
  );
  const common = {
    tags: list(row.tags).flatMap((t) => text(t, 100) ?? []),
    in: within.length > 0 ? [...new Set(within)] : [0],
    details: [] as SavedDetail[],
    ...optional("title", text(row.title, 500)),
    ...optional("author", text(row.author, 200)),
    ...optional("source", address(row.source)),
    ...optional("sourceTitle", text(row.sourceTitle, 500)),
  };
  if (row.kind === "note") {
    const words = text(row.text, 20_000);
    if (!words) return undefined;
    return { ...common, kind: "note", key: `note:${words}`, name: words.slice(0, 40), text: words };
  }
  if (row.kind === "link") {
    const url = address(row.url);
    if (!url) return undefined;
    const said = {
      ...optional("note", text(row.note, 20_000)),
      details: readDetails(row.details),
      ...optional("description", readDescription(row.description)),
    };
    return { ...common, ...said, kind: "link", key: `url:${url}`, name: url, url };
  }
  if (row.kind !== "file") return "other";
  const name = typeof row.file === "string" ? row.file : "";
  const entry = file.entries[name];
  if (!entry?.color || used.has(name)) return undefined;
  used.add(name);
  return {
    ...common,
    kind: "file",
    key: `moved:${entry.color}`,
    name: text(row.fileName, 255) ?? name.slice(name.lastIndexOf("/") + 1),
    ...optional("note", text(row.note, 20_000)),
    details: readDetails(row.details),
    ...optional("description", readDescription(row.description)),
  };
}

function readDescription(value: unknown): SavedDescription | undefined {
  if (!isObject(value)) return undefined;
  const kept = typeof value.words === "string" ? descriptionWords(value.words) : "";
  const words = [...kept].slice(0, DESCRIPTION_MAX).join("").trim();
  const by = value.by === "person" ? "person" : "agent";
  if (!words || (by === "agent" && holdsAddress(words))) return undefined;
  const language = LanguageTag.safeParse(value.language).data;
  return {
    ...{ words, by },
    ...optional("app", by === "agent" ? text(value.app, 120) : undefined),
    ...optional("language", language),
  };
}

function readDetails(value: unknown): SavedDetail[] {
  let room = DETAILS_WORDS_MAX;
  return list(value)
    .filter(isObject)
    .slice(0, DETAILS_MAX)
    .flatMap((d) => {
      const [x, y, width, height] = [d.x, d.y, d.width, d.height].map(Number) as [
        number,
        number,
        number,
        number,
      ];
      if (!(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1 && y + height <= 1))
        return [];
      const words = text(d.words, Math.min(DETAIL_WORDS_MAX, room));
      room -= words ? [...words].length : 0;
      return [{ place: { x, y, width, height }, ...optional("words", words) }];
    });
}

const optional = <K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };

// Making one -------------------------------------------------------------------

/** What of a collection goes into its file: its items and those inside it, each once, newest first. */
function going(lib: MockLibrary, id: CollectionID) {
  const collection = lib.tables.collection.get(id);
  if (!collection) throw new MockError("NOT_FOUND", `no collection ${id}`, { id });
  const below = [...lib.tables.collection.values()]
    .filter((c) => c.parentId === id)
    .sort((a, b) => a.position - b.position);
  // One hidden inside a collection in sight stays out; what is hidden is sent by itself.
  const isOut = (c: CollectionRow) =>
    !lib.sight.hidesCollection(id) && lib.sight.hidesCollection(c.id);
  const inside = below.filter((c) => !isOut(c));
  const all = [collection, ...inside];
  const leftOut: CollectionFileLeftOut = { hidden: 0, missing: 0, otherKinds: 0, places: 0 };
  const rows: { row: ItemRow; in: number[] }[] = [];
  const held = new Map<ItemID, number[]>();
  const unsent = new Set<ItemID>();
  for (const [n, c] of all.entries())
    for (const [, m] of lib.tables.collection_item.forOwner(c.id))
      held.set(m.itemId, [...(held.get(m.itemId) ?? []), n]);
  if (lib.sight.seer === "person")
    for (const c of below.filter(isOut))
      for (const [, m] of lib.tables.collection_item.forOwner(c.id))
        if (!held.has(m.itemId) && lib.tables.item.get(m.itemId)?.trashedAt === undefined)
          unsent.add(m.itemId);
  leftOut.hidden += unsent.size;
  for (const [itemId, where] of held) {
    const row = lib.tables.item.get(itemId);
    if (!row || row.trashedAt !== undefined) continue;
    if (row.hiddenAt !== undefined) leftOut.hidden++;
    else if (row.originalGone) leftOut.missing++;
    else if (row.kind === "file" && row.mime !== "application/pdf" && row.mime !== "image/svg+xml")
      leftOut.otherKinds++;
    else rows.push({ row, in: where });
  }
  rows.sort((a, b) => b.row.addedAt - a.row.addedAt || (a.row.id < b.row.id ? 1 : -1));
  return { collection, inside, rows, leftOut };
}

/** A note of its own; the words of a note that is an item are that item. */
const ownNote = (row: ItemRow): string | undefined => (row.kind === "note" ? undefined : row.note);

/** One of a picture the item no longer has would tell of what is not in the file. */
function sentDescription(lib: MockLibrary, row: ItemRow): SavedDescription | undefined {
  const said = descriptionView(lib, row);
  if (!said || said.earlierPicture) return undefined;
  const { words, origin, madeBy, language } = said;
  const byPerson = origin === "user" || origin === "sender";
  return {
    words,
    by: byPerson ? "person" : "agent",
    ...optional("app", byPerson ? undefined : madeBy.clientName),
    ...optional("language", language),
  };
}
const sizeOf = (row: ItemRow): number => row.byteSize ?? (row.kind === "note" ? 0 : 1000);

export function fileFacts(
  lib: MockLibrary,
  p: ParamsOf<"collections.fileFacts">,
): ResultOf<"collections.fileFacts"> {
  const { rows, leftOut } = going(lib, p.id);
  return {
    items: rows.length,
    byteSize: rows.reduce((sum, { row }) => sum + sizeOf(row), 0),
    notes: rows.filter(({ row }) => ownNote(row)).length,
    details: rows.filter(({ row }) => detailsOf(lib, row.id).length > 0).length,
    descriptions: rows.filter(({ row }) => sentDescription(lib, row)).length,
    // The mock's pictures say nothing of where they were taken.
    places: 0,
    leftOut,
  };
}

/** Saves one, and answers it with what the command says. */
export function saveFile(
  lib: MockLibrary,
  p: ParamsOf<"collections.saveFile">,
): { saved: SavedCollection; result: ResultOf<"collections.saveFile"> } {
  const refuse = (reason: string, message: string) => new MockError("INVALID", message, { reason });
  if (!p.path.endsWith(".squurl"))
    throw new MockError("INVALID", "collections.saveFile: invalid request", undefined, [
      { path: "$.params.path", message: "the file’s name ends in .squurl" },
    ]);
  if (p.path.startsWith(`${lib.libraryPath}/`))
    throw refuse("inside_library", "Choose a folder outside the library.");
  const { collection, inside, rows, leftOut } = going(lib, p.id);
  if (rows.length === 0) throw refuse("nothing_to_save", "There is nothing in it to save.");
  if (rows.length > COLLECTION_FILE_ITEMS_MAX)
    throw refuse("too_many_items", "It holds more items than one file takes.");
  const coverOf = (c: CollectionRow) => {
    const at = rows.findIndex(({ row }) => row.id === c.coverItemId);
    return at < 0 ? {} : { cover: at };
  };
  const as = (c: CollectionRow) => ({
    name: c.name,
    ...optional("color", c.color),
    ...coverOf(c),
  });
  // One of which nothing goes along is not named either: what it is called may be why.
  const filled = [0, ...inside.map((_, n) => n + 1)].filter(
    (n) => n === 0 || rows.some((r) => r.in.includes(n)),
  );
  const items = rows.map(({ row, in: within }): SavedItem => {
    const kind = row.kind === "note" ? "note" : row.url ? "link" : "file";
    const { color, mime, width, height, duration, byteSize, ingest } = row;
    const facts = Object.fromEntries(
      Object.entries({ color, mime, width, height, duration, byteSize, ingest }).filter(
        ([, v]) => v !== undefined,
      ),
    );
    return {
      kind,
      key: row.contentKey,
      facts: { ...facts, kind: row.kind },
      // The name of its file stays here once it has a title.
      name: row.title ?? row.fileName ?? row.url ?? "Item",
      ...optional("url", row.url),
      ...optional("text", row.kind === "note" ? row.note : undefined),
      ...optional("title", row.title),
      ...optional("note", p.notes ? ownNote(row) : undefined),
      ...optional("author", row.author),
      ...optional("source", row.sourceUrl),
      ...optional("sourceTitle", row.sourceTitle),
      tags: lib.tables.item_tag
        .forItem(row.id)
        .filter((t) => t.origin !== "auto")
        .flatMap((t) => lib.tables.tag.get(t.tagId)?.name ?? []),
      in: within.map((n) => filled.indexOf(n)),
      details: p.details
        ? detailsOf(lib, row.id).map((d) => ({ place: d.place, ...optional("words", d.words) }))
        : [],
      ...optional("description", p.descriptions ? sentDescription(lib, row) : undefined),
    };
  });
  return {
    saved: {
      ...as(collection),
      inside: inside.filter((_, n) => filled.includes(n + 1)).map(as),
      items,
      other: 0,
      unreadable: 0,
    },
    result: {
      path: p.path,
      items: items.length,
      byteSize: rows.reduce((sum, { row }) => sum + sizeOf(row), 0),
      leftOut,
      unchecked: p.places ? 0 : rows.filter(({ row }) => isUnread(row.mime)).length,
    },
  };
}

/** A video whose place Squurl does not read. */
const isUnread = (mime: string | undefined): boolean =>
  mime?.startsWith("video/") === true && !["video/mp4", "video/quicktime"].includes(mime);

// Against the library ----------------------------------------------------------

const folded = (name: string): string => name.normalize("NFC").toLowerCase();

/** The collections at the top that are called so, the one that shares most with `known` first. */
export function sameName(
  lib: MockLibrary,
  name: string,
  known: ReadonlySet<ItemID>,
): MoveSameName[] {
  const all = [...lib.tables.collection.values()];
  return all
    .filter((c) => c.parentId === undefined && folded(c.name) === folded(name))
    .sort((a, b) => a.position - b.position)
    .map((c) => {
      const held = new Set<ItemID>();
      for (const one of all.filter((x) => x === c || x.parentId === c.id))
        for (const [, m] of lib.tables.collection_item.forOwner(one.id))
          if (lib.tables.item.get(m.itemId)?.trashedAt === undefined) held.add(m.itemId);
      return { id: c.id, items: held.size, shared: [...held].filter((i) => known.has(i)).length };
    })
    .sort((a, b) => b.shared - a.shared);
}

/** "Smart ring 2", or the next number that is free. */
export function freeName(lib: MockLibrary, name: string): string {
  const taken = new Set(
    [...lib.tables.collection.values()]
      .filter((c) => c.parentId === undefined)
      .map((c) => folded(c.name)),
  );
  if (!taken.has(folded(name))) return name;
  for (let n = 2; ; n++) if (!taken.has(folded(`${name} ${n}`))) return `${name} ${n}`;
}
