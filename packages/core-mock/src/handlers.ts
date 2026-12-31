// Every version 0 command against the in-memory tables.

import { commandsByName } from "@squurl/api";
import { colorPlace } from "@squurl/api/color-order";
import type { CommandName, ParamsOf, ResultOf } from "@squurl/api/commands";
import {
  MOVE_WHOLE_MAX,
  PAGE_SIZES_MAX,
  SAVES_REMEMBERED_MAX,
  SHEET_ITEMS_MAX,
  SHEET_NAME_MAX,
  SHEET_SIDE_DEFAULT,
  SIMILAR_LIMIT_DEFAULT,
} from "@squurl/api/limits";
import { isPage } from "@squurl/api/page-card";
import { firstMatch, matchRank, queryWords, snippet, textMatches } from "@squurl/api/text-search";
import type {
  ActivityID,
  AddInput,
  AddOutcome,
  AddPicture,
  ApiError,
  ChangeEntity,
  ClosestAnswer,
  Collection,
  CollectionID,
  DetailID,
  GivenPicture,
  HoldingBoard,
  Item,
  ItemFilter,
  ItemID,
  ItemKind,
  ItemMatch,
  ItemSort,
  LayoutRow,
  MatchField,
  MediaFile,
  MediaVariant,
  PaletteEntry,
  PartColors,
  PicturePreview,
  PictureSubject,
  SheetEntry,
  SheetShows,
  Tag,
  TagID,
  TagOrigin,
  UpsertOutcome,
} from "@squurl/api/types";
import { isRead, paletteDistance } from "./analysis.ts";
import { touchesBoards } from "./board-allowance.ts";
import {
  type BoardChange,
  boardChanges,
  emptyPlaces,
  isUpkeep,
  placesOf,
  releaseHeld,
  settleBoards,
  settlePlaces,
} from "./board-rows.ts";
import { boardHandlers, checkRoom, fitsPicture } from "./boards.ts";
import { CLOSEST_KEYS, closest } from "./closest.ts";
import { fileFacts, type SavedItem, saveFile } from "./collection-file.ts";
import { colorMatch, libraryColors } from "./color.ts";
import {
  describeSent,
  descriptionHandlers,
  descriptionKey,
  descriptionMatch,
  descriptionText,
  descriptionView,
  isDescribed,
  pictureVersion,
} from "./descriptions.ts";
import { checkDetails, detailHandlers, detailMatch, detailsOf, detailView } from "./details.ts";
import { fakeFetch, fakeVisit } from "./fetch.ts";
import { base64Bytes, contentHash, contentKeyOf, textBytes } from "./ids.ts";
import type { Context, MockLibrary, SaveMark } from "./library.ts";
import { extOf, kindOfExt, mimeOfExt, probeData, probeLinkPicture } from "./media.ts";
import type { Bringing } from "./moves.ts";
import { textAmount } from "./noteText.ts";
import { isProgram } from "./programs.ts";
import { runsOf } from "./runs.ts";
import { checkSearches, searchHandlers } from "./searches.ts";
import { prefixUnits, sentence, touchedBy, touchedItemIds } from "./sentences.ts";
import { BOARDS_NOT_ALLOWED, isAboutBoards } from "./service.ts";
import {
  type ActivityRow,
  applyInverse,
  type CollectionRow,
  clash,
  type Entity,
  type ItemRow,
  MockError,
  type TagRow,
  Tx,
  tagKey,
  undoConflicts,
} from "./store.ts";
import { deleteItemRows, sealDeletion, sortIds, trashedIds } from "./trash.ts";

export type Handlers = {
  [K in CommandName]: (ctx: Context, params: ParamsOf<K>) => ResultOf<K>;
};

const DEFAULT_PAGE = 2000;
const iso = (ms: number): string => new Date(ms).toISOString();
const clean = (s: string | null | undefined): string | undefined => {
  const t = s?.trim();
  return t ? t : undefined;
};

// Views ----------------------------------------------------------------------

/** What an answer's rows say beside them about the links that carry a picture. */
function pagesOf(rows: readonly ItemRow[]): { pages?: number[] } {
  const pages = rows.flatMap((row, i) => (isPage(row) ? [i] : []));
  return pages.length > 0 ? { pages } : {};
}

/** An item's layout row. */
function layoutRow(lib: MockLibrary, row: ItemRow): LayoutRow {
  const { width, height } = lib.sizeOf(row);
  return [row.id, width, height, row.color ?? null];
}

function itemView(lib: MockLibrary, row: ItemRow): Item {
  const tags = lib.tables.item_tag
    .forItem(row.id)
    .map((t) => {
      const tag = lib.tables.tag.get(t.tagId) as TagRow;
      return {
        id: t.tagId,
        name: tag.name,
        origin: t.origin,
        ...(t.confidence !== undefined ? { confidence: t.confidence } : {}),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const collectionIds = lib.tables.collection_item.forItem(row.id).map((m) => m.collectionId);
  const {
    contentKey: _k,
    ingest: _i,
    originalGone: _g,
    capturedAt,
    addedAt,
    updatedAt,
    hiddenAt,
    trashedAt,
    trashedBy,
    ...rest
  } = row;
  const amount = textAmount(row);
  const pages = lib.pages.of(row)?.sizes.length;
  const details = detailsOf(lib, row.id);
  const description = descriptionView(lib, row);
  return {
    ...rest,
    ...lib.sizeOf(row),
    ...(amount !== undefined ? { textAmount: amount } : {}),
    ...(capturedAt !== undefined ? { capturedAt: iso(capturedAt) } : {}),
    addedAt: iso(addedAt),
    updatedAt: iso(updatedAt),
    ...(hiddenAt !== undefined ? { hiddenAt: iso(hiddenAt) } : {}),
    ...(lib.sight.hidesItem(row.id) ? { outOfSight: true as const } : {}),
    ...(trashedAt !== undefined ? { trashedAt: iso(trashedAt) } : {}),
    ...(trashedBy !== undefined ? { trashedBy: { ...trashedBy } } : {}),
    ...lib.analysis.fields(row),
    ...(pages ? { pageCount: pages } : {}),
    tags,
    collectionIds,
    ...(details.length > 0 ? { details: details.map(detailView) } : {}),
    ...(description ? { description } : {}),
  };
}

function liveCount(lib: MockLibrary, ids: Iterable<ItemID>): number {
  let n = 0;
  for (const id of ids) if (lib.tables.item.get(id)?.trashedAt === undefined) n++;
  return n;
}

function collectionView(lib: MockLibrary, row: CollectionRow): Collection {
  const members = lib.tables.collection_item.forOwner(row.id).map(([, m]) => m.itemId);
  const { hiddenAt, createdAt, updatedAt, ...rest } = row;
  const hiddenItems = members.filter((id) => {
    const item = lib.tables.item.get(id);
    return item?.hiddenAt !== undefined && item.trashedAt === undefined;
  }).length;
  return {
    ...rest,
    position: lib.sight.place(row),
    itemCount: liveCount(lib, members),
    ...(hiddenItems > 0 ? { hiddenItems } : {}),
    ...(hiddenAt !== undefined ? { hiddenAt: iso(hiddenAt) } : {}),
    createdAt: iso(createdAt),
    updatedAt: iso(updatedAt),
  };
}

function tagView(lib: MockLibrary, row: TagRow): Tag {
  const tagged = lib.tables.item_tag
    .forOwner(row.id)
    .map(([, t]) => t.itemId)
    .filter((id) => !lib.sight.hidesItem(id));
  const { createdAt, ...rest } = row;
  return { ...rest, itemCount: liveCount(lib, tagged), createdAt: iso(createdAt) };
}

function mustGet<T>(value: T | undefined, what: string, id: string): T {
  if (value === undefined) throw new MockError("NOT_FOUND", `${what} ${id} does not exist`, { id });
  return value;
}

function checkRev(rev: number, expected: number | undefined): void {
  if (expected !== undefined && expected !== rev) {
    throw new MockError("CONFLICT", `the record is at revision ${rev}, not ${expected}`, {
      reason: "stale_rev",
      rev,
    });
  }
}

// items.query -----------------------------------------------------------------

interface Query {
  filter: ItemFilter;
  sort: ItemSort;
  /** Its words together found nothing: the pages list what comes closest. */
  closest?: true;
}

/**
 * The items the changes of a batch, or of some activities, added or changed, from each activity's
 * journal (a read's is empty); undefined when the filter names neither.
 */
function batchItems(lib: MockLibrary, f: ItemFilter): Set<string> | undefined {
  const changedBy = (is: (a: ActivityRow) => boolean) => {
    const ids = new Set<string>();
    for (const a of lib.tables.activities) if (is(a)) touchedItemIds(a.ops, ids);
    return ids;
  };
  const inBatch = f.batchId && changedBy((a) => a.batchId === f.batchId);
  const inThese = f.activityIds && changedBy((a) => f.activityIds?.includes(a.id) ?? false);
  if (!inBatch || !inThese) return inBatch || inThese;
  return new Set([...inBatch].filter((id) => inThese.has(id)));
}

/**
 * `text` is `queryWords(f.text)` and `batch` is `batchItems(lib, f)`, each worked out once per
 * query.
 */
function matches(
  lib: MockLibrary,
  row: ItemRow,
  f: ItemFilter,
  text: string[] | null | undefined,
  batch: Set<string> | undefined,
): boolean {
  const scope = f.scope ?? "library";
  const inLibrary = row.trashedAt === undefined && row.hiddenAt === undefined;
  const inCollections = () => lib.tables.collection_item.countForItem(row.id) > 0;
  switch (scope) {
    case "library":
      if (!inLibrary) return false;
      break;
    case "unsorted":
      if (!inLibrary || inCollections()) return false;
      break;
    case "hidden":
      if (row.trashedAt !== undefined || row.hiddenAt === undefined) return false;
      break;
    case "trash":
      if (row.trashedAt === undefined) return false;
      break;
    case "all":
      if (row.trashedAt !== undefined) return false;
  }
  if (lib.sight.leavesOut(row.id, f)) return false;
  if (batch && !batch.has(row.id)) return false;
  for (const c of f.collectionIds ?? []) {
    if (!lib.tables.collection_item.has(`${c}/${row.id}`)) return false;
  }
  for (const t of f.tagIds ?? []) {
    if (!lib.tables.item_tag.has(`${row.id}/${t}`)) return false;
  }
  if (f.kinds && !f.kinds.includes(row.kind)) return false;
  if (f.picture !== undefined && isRead(row) !== f.picture) return false;
  if (f.description && !isDescribed(lib, row, f.description)) return false;
  if (f.untagged && lib.tables.item_tag.countForItem(row.id) > 0) return false;
  if (f.addedAfter && !(row.addedAt > Date.parse(f.addedAfter))) return false;
  if (f.addedBefore && !(row.addedAt < Date.parse(f.addedBefore))) return false;
  if (f.color !== undefined && !colorMatch(lib.analysis.fields(row).palette, f.color)) return false;
  if (text === null) return false;
  return !text || textMatches(text, searchTexts(lib, row).flat(), descriptionText(lib, row.id));
}

/**
 * An item's searchable texts in the groups `best_match` goes by: what a person writes of it, what
 * came with it or is said of a part of it, and what was read in its picture or its PDF. Its
 * description stands apart (`descriptionText`).
 */
function searchTexts(lib: MockLibrary, row: ItemRow): (string | undefined)[][] {
  const tagNames = lib.tables.item_tag
    .forItem(row.id)
    .map((t) => (lib.tables.tag.get(t.tagId) as TagRow).name);
  const read = lib.analysis.searchText(row.id);
  return [
    [row.title, row.note, ...tagNames],
    [
      row.author,
      row.fileName,
      row.sourceTitle,
      row.sourceUrl,
      row.url,
      ...detailsOf(lib, row.id).map((d) => d.words),
    ],
    [read, ...lib.analysis.searchLabels(row.id), ...lib.pages.words(row)],
  ];
}

/**
 * A row's place: numbers compared in turn, then the item id. For `nearest_color` the numbers are
 * the rounded distance in tenths (VIVID_AFTER more for a picture found only by its vivid color), the
 * matching entry's share negated and the added time negated, for `best_match` how the words fit (`matchRank`), for `by_color` the palette's place
 * (`colorPlace`) and for `by_likeness` the picture's (`likenessPlace`), each with the added time negated, all ascending; every other order has one number.
 * What comes closest to a search has its own (`closest`), ascending too.
 */
type Key = [number[], string];

/** More than any distance that matches, in tenths. */
const VIVID_AFTER = 1000;

/** How many numbers are in the keys of the orders that have more than one. */
const KEY_WIDTH: Partial<Record<ItemSort, number>> = {
  nearest_color: 3,
  best_match: 2,
  by_color: 2,
  by_likeness: 2,
};

function sortKey(lib: MockLibrary, row: ItemRow, q: Query, text: string[]): number[] {
  if (q.sort === "best_match") {
    return [matchRank(text, searchTexts(lib, row), descriptionText(lib, row.id)), -row.addedAt];
  }
  if (q.sort === "by_color") {
    return [colorPlace(lib.analysis.fields(row).palette), -row.addedAt];
  }
  if (q.sort === "by_likeness") return [lib.analysis.likenessPlace(row), -row.addedAt];
  if (q.sort === "nearest_color") {
    const m = colorMatch(lib.analysis.fields(row).palette, q.filter.color as number);
    if (!m) throw new Error("a row past the color filter has a match");
    return [Math.round(m.distance * 10) + (m.vivid ? VIVID_AFTER : 0), -m.share, -row.addedAt];
  }
  return [q.sort === "most_viewed" ? row.viewCount : row.addedAt];
}

function compare({ sort, closest }: Query, a: Key, b: Key): number {
  const dir = sort === "oldest" && !closest ? 1 : -1;
  const numbers = closest || KEY_WIDTH[sort] ? 1 : dir;
  for (const [i, x] of a[0].entries()) {
    const y = b[0][i] as number;
    if (x !== y) return (x - y) * numbers;
  }
  return a[1] < b[1] ? -dir : a[1] > b[1] ? dir : 0;
}

/**
 * Cursor: `<epoch>.<query id>.<sort keys joined by ~>.<item id>`; unknown or foreign ones expire.
 * The next page starts after the first row that compares past the cursor's keys, so equal keys
 * never skip or repeat a row while the library stays as it is.
 */
function itemsQuery(
  ctx: Context,
  p: ParamsOf<"items.query">,
  command: CommandName = "items.query",
): ResultOf<"items.query"> {
  const lib = ctx.lib;
  let query: Query;
  let queryId: string;
  let after: Key | undefined;
  if (p.cursor) {
    const [epoch, qid, key, id] = p.cursor.split(".");
    const known = qid ? (lib.recallQuery(qid, ctx.client.id) as Query | undefined) : undefined;
    const numbers = key === undefined || key === "" ? [] : key.split("~").map(Number);
    const width = known?.closest ? CLOSEST_KEYS : ((known && KEY_WIDTH[known.sort]) ?? 1);
    if (
      epoch !== lib.sight.epoch ||
      !known ||
      !id ||
      numbers.length !== width ||
      numbers.some(Number.isNaN)
    ) {
      throw new MockError("CURSOR_EXPIRED", "this cursor can no longer be used; query again");
    }
    query = known;
    queryId = qid as string;
    after = [numbers, id];
  } else {
    const filter = p.filter ?? {};
    if (p.sort === "nearest_color" && filter.color === undefined) {
      throw new MockError("INVALID", `${command}: invalid request`, undefined, [
        { path: "$.params.sort", message: "nearest_color needs filter.color" },
      ]);
    }
    if (p.sort === "best_match" && queryWords(filter.text) === undefined) {
      throw new MockError("INVALID", `${command}: invalid request`, undefined, [
        { path: "$.params.sort", message: "best_match needs filter.text" },
      ]);
    }
    query = { filter, sort: p.sort ?? (filter.color !== undefined ? "nearest_color" : "newest") };
    queryId = lib.rememberQuery(query, ctx.client.id);
  }
  const text = queryWords(query.filter.text);
  let all: { row: ItemRow; key: Key }[] = [];
  if (!query.closest) {
    const batch = batchItems(lib, query.filter);
    all = [...lib.tables.item.values()]
      .filter((r) => matches(lib, r, query.filter, text, batch))
      .map((r) => ({ row: r, key: [sortKey(lib, r, query, text ?? []), r.id] as Key }))
      .sort((a, b) => compare(query, a.key, b.key));
    if (p.closest && text && goesBeyond(lib, query.filter, text, all)) {
      query = { ...query, closest: true };
      queryId = lib.rememberQuery(query, ctx.client.id);
    }
  }
  let says: ClosestAnswer | undefined;
  if (query.closest) {
    const found = closest(query.filter.text ?? "", candidates(lib, query.filter));
    all = found?.rows.map(({ item, keys }) => ({ row: item.row, key: [keys, item.id] })) ?? [];
    says = found?.says;
  }
  const start = after ? all.findIndex((x) => compare(query, x.key, after as Key) > 0) : 0;
  const limit = p.limit ?? DEFAULT_PAGE;
  const page = start < 0 ? [] : all.slice(start, start + limit);
  const last = page.at(-1);
  const more = start >= 0 && start + limit < all.length;
  return {
    total: all.length,
    rows: page.map(({ row }): LayoutRow => layoutRow(ctx.lib, row)),
    // One amount per row, and none at all on a page without a note.
    ...(page.some(({ row }) => row.kind === "note")
      ? { textAmounts: page.map(({ row }) => textAmount(row) ?? 0) }
      : {}),
    ...pagesOf(page.map(({ row }) => row)),
    cursor:
      more && last ? `${lib.sight.epoch}.${queryId}.${last.key[0].join("~")}.${last.key[1]}` : null,
    ...(says ? { closest: says } : {}),
  };
}

/**
 * Whether a search goes on to what comes closest beyond what it `found`: when that is nothing, and for
 * a color word also when only their descriptions gave the items found every word, and pictures that
 * have the color complete the search beside them.
 */
function goesBeyond(
  lib: MockLibrary,
  filter: ItemFilter,
  text: string[],
  found: { row: ItemRow }[],
): boolean {
  if (found.length === 0) return true;
  if (found.some(({ row }) => textMatches(text, searchTexts(lib, row).flat()))) return false;
  const says = closest(filter.text ?? "", candidates(lib, filter))?.says;
  return says?.most === says?.words && !!says?.colors.length;
}

/** The items a filter admits, whatever its words, as `closest` reads them. */
function candidates(lib: MockLibrary, filter: ItemFilter) {
  const batch = batchItems(lib, filter);
  return [...lib.tables.item.values()]
    .filter((row) => matches(lib, row, filter, undefined, batch))
    .map((row) => ({
      row,
      id: row.id,
      addedAt: row.addedAt,
      groups: searchTexts(lib, row),
      description: descriptionText(lib, row.id),
      palette: lib.analysis.fields(row).palette,
    }));
}

// items.add and sync.upsert ----------------------------------------------------

/** The bytes of the picture sent with a link. */
function pictureBytes(input: AddInput): Uint8Array | undefined {
  return input.kind === "url" && input.picture ? base64Bytes(input.picture.base64) : undefined;
}

/** What a link's row says of the picture sent with it; undefined for bytes it cannot carry. */
function pictureFacts(
  bytes: Uint8Array | undefined,
): Pick<ItemRow, "mime" | "width" | "height" | "byteSize"> | undefined {
  const probed = bytes && probeLinkPicture(bytes);
  return probed && { ...probed, byteSize: bytes.length };
}

/** The pictures nearest to a palette among those the filter admits, nearest first. */
function nearestTo(
  lib: MockLibrary,
  own: PaletteEntry[],
  /** The item it is the palette of, if it is one's: that one stands before all others. */
  id: ItemID | undefined,
  p: { filter?: ItemFilter | undefined; limit?: number | undefined },
  admits: (row: ItemRow) => boolean,
): ResultOf<"items.similar"> {
  const filter = p.filter ?? {};
  const text = queryWords(filter.text);
  const batch = batchItems(lib, filter);
  let pending = false;
  const found: { row: ItemRow; distance: number }[] = [];
  for (const row of lib.tables.item.values()) {
    if (!admits(row) || !matches(lib, row, filter, text, batch)) continue;
    const theirs = lib.analysis.fields(row);
    if (theirs.analysis === "pending") pending = true;
    // The very same picture is known by its content, also before it has been read.
    if (row.id === id) found.push({ row, distance: 0 });
    else if (theirs.palette) {
      const measured = id && lib.analysis.measuredDistance(id, row.id);
      found.push({ row, distance: measured ?? paletteDistance(own, theirs.palette) });
    }
  }
  const first = (row: ItemRow) => (row.id === id ? 0 : 1);
  found.sort(
    (a, b) =>
      first(a.row) - first(b.row) || a.distance - b.distance || (a.row.id < b.row.id ? -1 : 1),
  );
  const nearest = found.slice(0, p.limit ?? SIMILAR_LIMIT_DEFAULT);
  return {
    rows: nearest.map(({ row }): LayoutRow => layoutRow(lib, row)),
    distances: nearest.map((n) => n.distance),
    ...pagesOf(nearest.map((n) => n.row)),
    state: pending ? "pending" : "ready",
  };
}

/** A picture asked about, as the input an add of it would be. */
const asInput = (picture: Exclude<GivenPicture, { kind: "look" }>): AddInput =>
  picture.kind === "file" ? picture : { ...picture, mime: "application/octet-stream" };

/** The mock's look of a picture is its content key. */
function lookOf(look: string): string {
  const key = new TextDecoder().decode(base64Bytes(look));
  if (/^(data|file|moved):/.test(key)) return key;
  throw new MockError("INVALID", "this look is not one items.likePicture gave");
}

/** The mock draws nothing: the smallest PNG stands in for the small copy of a picture. */
const PREVIEW: PicturePreview = {
  mime: "image/png",
  base64:
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  width: 1,
  height: 1,
};

/** The boards out of the Trash that hold one of these items, the one changed last first. */
function boardsHolding(lib: MockLibrary, ids: ReadonlySet<ItemID>): HoldingBoard[] {
  const on = new Map<string, Set<ItemID>>();
  for (const { boardId, itemId } of lib.tables.board_node.values()) {
    if (itemId && ids.has(itemId)) on.set(boardId, (on.get(boardId) ?? new Set()).add(itemId));
  }
  return [...lib.tables.board.values()]
    .filter((b) => b.trashedAt === undefined && on.has(b.id))
    .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1))
    .map((b) => ({
      id: b.id,
      name: b.name,
      itemIds: [...ids].filter((i) => on.get(b.id)?.has(i)),
    }));
}

/** The new item a valid input describes, without id and times. */
function describe(
  input: AddInput,
  isFromElsewhere: boolean,
): Omit<ItemRow, "id" | "addedAt" | "updatedAt" | "rev"> {
  const details: Partial<ItemRow> & { viewCount: number } = { viewCount: 0 };
  for (const k of ["title", "note", "sourceUrl", "sourceTitle", "author"] as const) {
    const v = clean(input[k]);
    if (v !== undefined) details[k] = v;
  }
  if (input.capturedAt) details.capturedAt = Date.parse(input.capturedAt);
  // Pseudo-dimensions for inputs the mock cannot measure, stable per content.
  const dims = (key: string) => {
    const h = Number.parseInt(contentHash(textBytes(key)).slice(0, 6), 16);
    return { width: 800 + (h % 800), height: 600 + ((h >> 10) % 900) };
  };
  switch (input.kind) {
    case "file": {
      if (!input.path.startsWith("/")) {
        throw new MockError("INVALID", "file paths must be absolute", { path: input.path });
      }
      const name = input.path.split("/").pop() ?? input.path;
      // The mock reads no file: the kind and type its name gives, a stand-in size for a picture,
      // a video or a PDF (a letter page), and no preview for anything else, as the real core.
      const ext = extOf(name);
      const kind = kindOfExt(ext);
      const mime = mimeOfExt(ext);
      const drawn = kind !== "file" || ext === "pdf";
      return {
        kind,
        fileName: name,
        ...(mime ? { mime } : {}),
        contentKey: `file:${input.path}`,
        ...(ext === "pdf"
          ? { width: 612, height: 792 }
          : drawn
            ? dims(input.path)
            : { width: 0, height: 0 }),
        ...(drawn ? {} : { ingest: "no_preview" as const }),
        ...details,
      };
    }
    case "url":
      return {
        kind: "url",
        url: input.url,
        sourceUrl: input.url,
        contentKey: `url:${input.url}`,
        // No picture, so no natural size, as the real core answers: a short plain card.
        width: 0,
        height: 0,
        ...pictureFacts(pictureBytes(input)),
        ...details,
      };
    case "data": {
      const bytes = base64Bytes(input.base64);
      const { mime, ...probed } = probeData(bytes, input.mime, input.fileName, isFromElsewhere);
      return {
        ...probed,
        ...(mime ? { mime } : {}),
        byteSize: bytes.length,
        ...(input.fileName ? { fileName: input.fileName } : {}),
        contentKey: contentKeyOf(bytes),
        ...details,
      };
    }
    case "note":
      return {
        kind: "note",
        note: clean(input.text) ?? input.text,
        contentKey: `note:${contentHash(textBytes(input.text))}`,
        // The real core's stored placeholder; never read: a note has no size (noteText.ts).
        width: 800,
        height: 600,
        ...details,
      };
  }
}

/** The same, where a file given by its path is a picture that lies on the mock's disk: what it holds. */
function describeIn(ctx: Context, input: AddInput): ReturnType<typeof describe> {
  const described = describe(input, ctx.client.kind !== "app");
  const color = input.kind === "file" ? ctx.lib.moves.colorAt(input.path) : undefined;
  if (color) return { ...described, contentKey: `moved:${color}` };
  const look = ctx.lib.looks.get(described.contentKey);
  return look
    ? { ...described, width: look.width, height: look.height, color: look.color }
    : described;
}

/** Only the app and the CLI may name a file for the core to read (see AddFileInput). */
function checkInput(ctx: Context, input: AddInput): void {
  if (input.kind === "file" && ctx.client.kind !== "app" && ctx.client.kind !== "cli") {
    throw new MockError(
      "SCOPE_DENIED",
      `a ${ctx.client.kind} client cannot add by file path; send the bytes as a data input`,
    );
  }
  if (input.kind === "url" && input.picture && input.expect === "media") {
    throw new MockError("INVALID", "a picture is for a link: leave it out with expect media");
  }
  if (isCollectionFile(input)) {
    throw new MockError(
      "INVALID",
      "a collection saved as a file is no item; open it in Squurl to add it",
      {
        reason: "collection_file",
      },
    );
  }
  if (ctx.client.kind !== "app" && isProgram(input)) {
    throw new MockError(
      "INVALID",
      "a program, script, installer, disk image or file location is not saved from another app; send a picture, a video, a PDF or a link",
      { reason: "program" },
    );
  }
}

/**
 * A collection saved as one file, which nothing keeps as a file it does not know: by its ending, or
 * by its first bytes, a ZIP whose first entry is `squurl.json`. A path's bytes are not read here.
 */
function isCollectionFile(input: AddInput): boolean {
  if (input.kind === "file") return /\.squurl$/i.test(input.path);
  if (input.kind !== "data") return false;
  if (/\.squurl$/i.test(input.fileName ?? "")) return true;
  const head = atob(input.base64.slice(0, 56));
  return (
    head.startsWith("PK\u0003\u0004") &&
    head.slice(26, 28) === "\u000b\0" &&
    head.slice(30, 41) === "squurl.json"
  );
}

/**
 * A url input that asks for media, downloaded (from the fake) and turned into the data input it
 * is then stored as; any other input unchanged. Throws the input's FETCH_FAILED error.
 */
function fetched(ctx: Context, input: AddInput): AddInput {
  if (input.kind !== "url" || input.expect !== "media") return input;
  const result = fakeFetch(input.url, ctx.client.kind !== "app");
  if (!result.ok) throw new FetchFailed(result.error);
  const { kind: _kind, url, expect: _expect, picture: _picture, ...details } = input;
  const segment = result.finalUrl.pathname.split("/").pop() ?? "";
  let fileName: string | undefined;
  try {
    fileName = clean(decodeURIComponent(segment))?.slice(0, 255);
  } catch {
    fileName = clean(segment)?.slice(0, 255);
  }
  return {
    ...details,
    kind: "data",
    mime: result.mime,
    base64: bytesBase64(result.bytes),
    ...(fileName && !fileName.includes("/") ? { fileName } : {}),
    sourceUrl: details.sourceUrl ?? url,
  };
}

class FetchFailed extends Error {
  constructor(readonly error: ApiError) {
    super(error.message);
  }
}

function bytesBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Runs `fetched` and the input checks; the input to store, or the outcome's error. */
function prepareInput(ctx: Context, input: AddInput): AddInput | ApiError {
  try {
    checkInput(ctx, input);
    return fetched(ctx, input);
  } catch (error) {
    if (error instanceof FetchFailed) return error.error;
    if (error instanceof MockError) {
      const { code, message, details } = error;
      return { code, message, ...(details ? { details } : {}) };
    }
    throw error;
  }
}

function findByContent(lib: MockLibrary, key: string): ItemRow | undefined {
  // One in sight comes before one out of sight, which an agent's copy can stand beside.
  const all = [...lib.tables.item.values()].filter((row) => row.contentKey === key);
  return all.find((row) => !lib.sight.hidesItem(row.id)) ?? all[0];
}

function tagOrigin(ctx: Context): TagOrigin {
  return ctx.client.kind === "agent" ? "agent" : "user";
}

function ensureTag(
  ctx: Pick<Context, "lib">,
  tx: Tx,
  name: string,
): { row: TagRow; created: boolean } {
  const wanted = clean(name);
  if (!wanted) throw new MockError("INVALID", "tag name is empty");
  for (const row of ctx.lib.tables.tag.values()) {
    if (tagKey(row.name) === tagKey(wanted)) return { row, created: false };
  }
  const id = ctx.lib.makeId<TagID>("tag");
  const row = tx.put("tag", id, { id, name: wanted, createdAt: tx.now, rev: 0 });
  return { row, created: true };
}

/** Tags one item; false when it already had the tag. A person's tag takes the place of a suggestion. */
function tagItem(
  tx: Tx,
  itemId: ItemID,
  tagId: TagID,
  origin: TagOrigin,
  confidence?: number,
): boolean {
  const key = `${itemId}/${tagId}`;
  const current = tx.get("item_tag", key);
  if (current) {
    if (origin === "user" && current.origin !== "user") {
      const { confidence: _suggested, ...rest } = current;
      tx.put("item_tag", key, { ...rest, origin });
    }
    return false;
  }
  tx.put("item_tag", key, {
    itemId,
    tagId,
    origin,
    ...(confidence !== undefined && origin !== "user" ? { confidence } : {}),
    addedAt: tx.now,
    rev: 0,
  });
  return true;
}

function addToCollection(
  lib: MockLibrary,
  tx: Tx,
  collectionId: CollectionID,
  itemId: ItemID,
): boolean {
  const key = `${collectionId}/${itemId}`;
  if (tx.get("collection_item", key)) return false;
  let position = 0;
  for (const [, m] of lib.tables.collection_item.forOwner(collectionId)) {
    position = Math.max(position, m.position);
  }
  tx.put("collection_item", key, {
    collectionId,
    itemId,
    position: position + 1,
    addedAt: tx.now,
    rev: 0,
  });
  return true;
}

function insertItem(ctx: Context, tx: Tx, input: AddInput): ItemRow {
  const id = ctx.lib.makeId<ItemID>("itm");
  const row = tx.put("item", id, {
    id,
    ...describeIn(ctx, input),
    addedAt: tx.now,
    updatedAt: tx.now,
    rev: 0,
  });
  const bytes = input.kind === "data" ? base64Bytes(input.base64) : pictureBytes(input);
  ctx.lib.analysis.begin(row, bytes, ctx.lib.looks.get(row.contentKey)?.palette);
  ctx.lib.pages.begin(row, bytes);
  return row;
}

/** Whether this client may change an item that is there with what it adds. */
function mayChangeItems({ client }: Context): boolean {
  return (client.kind !== "agent" && client.kind !== "cli") || client.scopes.includes("organize");
}

/** Gives a link that is there the picture that came with it, and says what became of it. */
function givePicture(ctx: Context, tx: Tx, row: ItemRow, input: AddInput): AddPicture | undefined {
  const bytes = pictureBytes(input);
  if (!bytes) return undefined;
  if (isPage(row)) return "kept";
  if (!mayChangeItems(ctx)) return "not_allowed";
  const facts = pictureFacts(bytes);
  if (!facts) return "unreadable";
  ctx.lib.analysis.begin(tx.put("item", row.id, { ...row, ...facts, updatedAt: tx.now }), bytes);
  return "added";
}

/** Squurl visits a page only when the person asks, and only the app is the person's hand. */
function onlyTheApp({ client }: Context): void {
  if (client.kind === "app") return;
  throw new MockError("SCOPE_DENIED", "only the app visits the page of a link", {
    reason: "app_only",
  });
}

/** The row of `setting` that says where new saves go. */
const SAVES_TO = "saves.collection";

/** The collection that takes new saves; one that is gone takes none, until its deletion is undone. */
function savesTo(lib: MockLibrary): CollectionRow | undefined {
  const id = lib.tables.setting.get(SAVES_TO)?.collectionId;
  return id && lib.tables.collection.get(id);
}

const named = ({ id, name }: CollectionRow) => ({ id, name });

/** What a client that may read is told of an item it saved again. */
function known({ lib, client }: Context, row: ItemRow) {
  if (!client.scopes.includes("read") || row.trashedAt !== undefined || row.hiddenAt !== undefined)
    return {};
  const ids = lib.tables.collection_item.forItem(row.id).map((m) => m.collectionId);
  return {
    collectionIds: ids.sort().slice(0, 20),
    ...(row.note === undefined ? {} : { note: row.note }),
  };
}

/** The collections an item is in, with the revision of each place. */
const revsOf = (lib: MockLibrary, id: ItemID): ReadonlyMap<CollectionID, number> =>
  new Map(lib.tables.collection_item.forItem(id).map((m) => [m.collectionId, m.rev]));

/**
 * Keeps how a save of the app or the extension left an item, for `items.amendSave`. Saved again, the
 * place that an earlier save made is still its own while nobody touched it, and a save that wrote
 * nothing goes on in the earlier one's batch.
 */
function remember(ctx: Context, id: ItemID, made: CollectionID | undefined, wrote: boolean): void {
  if (ctx.client.kind !== "app" && ctx.client.kind !== "extension") return;
  const saves = ctx.lib.saves.get(ctx.client.id) ?? new Map<ItemID, SaveMark>();
  ctx.lib.saves.set(ctx.client.id, saves);
  const before = saves.get(id);
  const places = revsOf(ctx.lib, id);
  const kept =
    before?.made &&
    places.has(before.made) &&
    places.get(before.made) === before.places.get(before.made)
      ? before.made
      : undefined;
  saves.delete(id);
  saves.set(id, {
    places,
    made: made ?? kept,
    batchId: wrote ? ctx.batchId : (before?.batchId ?? ctx.batchId),
    wroteIn: wrote ? ctx.batchId : undefined,
  });
  for (const old of saves.keys()) if (saves.size > SAVES_REMEMBERED_MAX) saves.delete(old);
}

/** The `items.add` that made or filed the item was undone. */
const isUndone = (lib: MockLibrary, id: ItemID, { wroteIn }: SaveMark): boolean =>
  wroteIn !== undefined &&
  lib.tables.activities.some(
    (a) =>
      a.batchId === wroteIn &&
      a.command === "items.add" &&
      a.undoneBy !== undefined &&
      a.ops.some((op) => op.key.split("/").includes(id)),
  );

function amendSave(ctx: Context, p: ParamsOf<"items.amendSave">): ResultOf<"items.amendSave"> {
  const { lib, client } = ctx;
  if (p.note !== undefined && p.noteWas === undefined)
    throw new MockError("INVALID", "a note needs noteWas, the one it was written over");
  const saves = lib.saves.get(client.id);
  const ids = [...new Set(p.ids)];
  if (!saves || ids.some((id) => !saves.has(id)))
    throw new MockError("SCOPE_DENIED", "only what this client saved since Squurl was opened", {
      reason: "not_own_save",
    });
  const to = p.collectionId
    ? mustGet(lib.tables.collection.get(p.collectionId), "collection", p.collectionId)
    : undefined;
  const batchId = ctx.asked ?? saves.get(ids[0] as ItemID)?.batchId ?? ctx.batchId;
  const { activityId } = lib.write(
    client,
    ctx.command,
    batchId,
    (moved: number) => (moved > 0 ? sentence.moved(moved, to?.name) : sentence.edited(ids.length)),
    (tx) => {
      let moved = 0;
      const settled = new Map<ItemID, SaveMark>();
      for (const id of ids) {
        const row = mustGet(tx.get("item", id), "item", id);
        const mark = saves.get(id) as SaveMark;
        // What a person touched since the save is theirs.
        const touched = () =>
          new MockError("CONFLICT", "the item changed since it was saved", {
            reason: "changed_since",
            itemId: id,
          });
        if (row.trashedAt !== undefined || row.hiddenAt !== undefined || isUndone(lib, id, mark))
          throw touched();
        const now = row.note ?? null;
        if (p.note !== undefined && now !== (p.note || null)) {
          if (now !== (p.noteWas || null)) throw touched();
          const { note: _, ...rest } = row;
          tx.put("item", id, { ...rest, ...(p.note ? { note: p.note } : {}), updatedAt: tx.now });
        }
        if (p.collectionId === undefined) continue;
        const places = revsOf(lib, id);
        if (
          places.size !== mark.places.size ||
          [...places].some(([c, r]) => mark.places.get(c) !== r)
        )
          throw touched();
        if (mark.made === to?.id) continue;
        if (mark.made) tx.delete("collection_item", `${mark.made}/${id}`);
        const comes = to !== undefined && addToCollection(lib, tx, to.id, id);
        if (mark.made || comes) moved++;
        settled.set(id, { ...mark, made: comes ? to.id : undefined, places: revsOf(lib, id) });
      }
      // Last: a write that is taken back leaves the marks as they were.
      for (const [id, mark] of settled) saves.set(id, mark);
      return moved;
    },
  );
  return { ...(to ? { collection: named(to) } : {}), activityId };
}

function itemsAdd(ctx: Context, p: ParamsOf<"items.add">): ResultOf<"items.add"> {
  const lib = ctx.lib;
  if (p.collectionId)
    mustGet(lib.tables.collection.get(p.collectionId), "collection", p.collectionId);
  const added: ItemID[] = [];
  const pictured: ItemID[] = [];
  const back: ItemID[] = [];
  // Downloads happen before the write, as in the real core.
  const prepared = p.inputs.map((input) => prepareInput(ctx, input));
  // An agent says where a save goes, or it goes to the Inbox.
  const saves = p.collectionId || ctx.client.kind === "agent" ? undefined : savesTo(lib);
  const isUnseen = saves && lib.sight.seer === "agent" && lib.sight.hidesCollection(saves.id);
  const taking = isUnseen ? undefined : saves;
  const collection = p.collectionId ? lib.tables.collection.get(p.collectionId) : taking;
  let filed = 0;
  const { value: outcomes, activityId } = ctx.write(
    () =>
      pictured.length > 0
        ? sentence.addedPictures(added.length + filed, pictured.length, collection?.name)
        : sentence.added(added.length + filed, collection?.name),
    (tx) =>
      prepared.map((input, index): AddOutcome => {
        if (!("kind" in input)) return { status: "failed", index, error: input };
        let described: ReturnType<typeof describe>;
        try {
          described = describeIn(ctx, input);
        } catch (error) {
          if (!(error instanceof MockError)) throw error;
          const { code, message, details } = error;
          return {
            status: "failed",
            index,
            error: { code, message, ...(details ? { details } : {}) },
          };
        }
        const existing = findByContent(lib, described.contentKey);
        const isOut = existing !== undefined && lib.sight.hidesItem(existing.id);
        // For an agent it is not there: what it sends is a new item.
        if (existing && !(isOut && lib.sight.seer === "agent")) {
          // The same bytes put a missing original back, as the real core does.
          if (existing.originalGone && (input.kind === "data" || input.kind === "file")) {
            delete existing.originalGone;
            back.push(existing.id);
          }
          const picture = givePicture(ctx, tx, existing, input);
          if (picture === "added") pictured.push(existing.id);
          const files =
            taking !== undefined &&
            existing.trashedAt === undefined &&
            existing.hiddenAt === undefined &&
            !isOut &&
            mayChangeItems(ctx) &&
            addToCollection(lib, tx, taking.id, existing.id);
          if (files) filed++;
          remember(ctx, existing.id, files ? taking.id : undefined, files || picture === "added");
          return {
            status: "duplicate",
            index,
            id: existing.id,
            trashed: existing.trashedAt !== undefined,
            hidden: existing.hiddenAt !== undefined || isOut,
            ...(picture ? { picture } : {}),
            ...(files ? { filed: true } : {}),
            ...(isOut ? {} : known(ctx, existing)),
          };
        }
        const row = insertItem(ctx, tx, input);
        if (collection) addToCollection(lib, tx, collection.id, row.id);
        remember(ctx, row.id, collection?.id, true);
        for (const name of p.tags ?? [])
          tagItem(tx, row.id, ensureTag(ctx, tx, name).row.id, tagOrigin(ctx));
        added.push(row.id);
        const picture = pictureBytes(input) && (isPage(row) ? "added" : "unreadable");
        return { status: "added", index, id: row.id, ...(picture ? { picture } : {}) };
      }),
  );
  if (activityId) {
    announceMedia(lib, [...added, ...pictured], isMeasuredAtOnce);
  }
  if (back.length) lib.mediaReady(back, ["original"]);
  return { outcomes, activityId, ...(collection ? { collection: named(collection) } : {}) };
}

/** The first item, collection or board among the conflicts of an undo (`entity/id`), by its id. */
function changedOf(conflicts: readonly string[]): Record<string, string> {
  for (const conflict of conflicts) {
    const id = /\b(itm|col|brd)_[0-9A-Z]{26}/.exec(conflict);
    if (id)
      return { [{ itm: "itemId", col: "collectionId", brd: "boardId" }[id[1] as "itm"]]: id[0] };
  }
  return {};
}

/** How a move adds a file: as `items.add` does, with its own dates. */
export function bringing(lib: MockLibrary): Bringing {
  const keyOf = (key: string) => `moved:${key}`;
  return {
    existing: ({ key }) => findByContent(lib, keyOf(key))?.id,
    insert(tx, { path, key, at, addedAt, ...details }) {
      const id = lib.makeId<ItemID>("itm");
      const described = describe({ kind: "file", path, capturedAt: iso(at), ...details }, false);
      const row = tx.put("item", id, {
        id,
        ...described,
        contentKey: keyOf(key),
        addedAt,
        updatedAt: tx.now,
        rev: 0,
      });
      lib.analysis.begin(row, undefined);
      lib.pages.begin(row, undefined);
      return id;
    },
    file: (tx, collection, item) => addToCollection(lib, tx, collection, item),
    // The tags are the person's own, whichever of the two clients brings them.
    tag: (tx, item, name) => tagItem(tx, item, ensureTag({ lib }, tx, name).row.id, "user"),
    arrived: (items) => announceMedia(lib, items, (row) => !isSvg(row)),
    known: (item) => findByContent(lib, savedKey(item))?.id,
    add(tx, item, addedAt) {
      const id = lib.makeId<ItemID>("itm");
      const { title, author, note, source: sourceUrl, sourceTitle } = item;
      const details = Object.fromEntries(
        Object.entries({ title, author, note, sourceUrl, sourceTitle }).filter(([, v]) => v),
      );
      const described = describe(
        item.kind === "note"
          ? { kind: "note", text: item.text ?? "", ...details }
          : item.kind === "link"
            ? { kind: "url", url: item.url ?? "", ...details }
            : { kind: "file", path: `/${item.name}`, ...details },
        false,
      );
      const row = tx.put("item", id, {
        id,
        ...described,
        ...item.facts,
        contentKey: savedKey(item),
        addedAt,
        updatedAt: tx.now,
        rev: 0,
      });
      lib.analysis.begin(row, undefined);
      lib.pages.begin(row, undefined);
      return id;
    },
    restore(tx, item) {
      const row = tx.get("item", item);
      if (row?.trashedAt === undefined) return false;
      const { trashedAt: _at, trashedBy: _by, ...rest } = row;
      tx.put("item", item, { ...rest, updatedAt: tx.now });
      return true;
    },
    point(tx, item, details, by) {
      if (!by || !isRead(tx.get("item", item) as ItemRow)) return;
      const madeBy = { clientId: by.id, clientName: by.name, clientKind: by.kind };
      for (const { place, words } of details) {
        const id = lib.makeId<DetailID>("det");
        const at = { createdAt: tx.now, updatedAt: tx.now };
        const said = words ? { words } : {};
        tx.put("item_detail", `${item}/${id}`, {
          ...{ id, itemId: item, place, ...said, madeBy, ...at },
          rev: 0,
        });
      }
    },
    describe(tx, item, said, by) {
      const row = tx.get("item", item) as ItemRow;
      if (by && isRead(row)) describeSent(tx, row, said, by);
    },
  };
}

/** What an item of a collection file is known by: the same as if it had been added here. */
const savedKey = (item: SavedItem): string =>
  item.kind === "note" && item.text !== undefined
    ? `note:${contentHash(textBytes(item.text))}`
    : item.key;

/** The page to open for a search: the first with every word of it, else the first with any. */
function pageToOpen(query: string[], words: string[]): ItemMatch["page"] {
  const every = words.findIndex((text) => textMatches(query, [text]));
  const at = every >= 0 ? every : words.findIndex((text) => firstMatch(query, text));
  const text = words[at];
  const first = firstMatch(query, text);
  return text && first ? { page: at + 1, snippet: snippet(text, first) } : undefined;
}

// items.media ----------------------------------------------------------------------

const LONG_EDGE: Record<Exclude<MediaVariant, "original">, number> = {
  // The real core's files: ingest's 256 and 1536 px thumbnails.
  thumbnail: 256,
  large: 1536,
};

/** A save kept as a file, or a link that carries a picture: what the library holds a file of. */
function hasOriginal(row: ItemRow | undefined): row is ItemRow {
  if (row === undefined || row.kind === "note") return false;
  return isPage(row) || (row.kind !== "url" && row.kind !== "post");
}

/** A save the real core's ingest makes previews for: a picture, a video's frame, a PDF's page. */
function hasPreview(row: ItemRow | undefined): row is ItemRow {
  return hasOriginal(row) && row.ingest === undefined && row.width > 0 && row.height > 0;
}

const isSvg = (row: ItemRow): boolean => row.mime === "image/svg+xml";

/** The real core reads a picture's size as it stores it; a move's videos and PDFs have theirs too. */
const isMeasuredAtOnce = (row: ItemRow): boolean =>
  (row.kind === "image" || row.kind === "gif" || isPage(row)) && !isSvg(row);

/**
 * The mock makes derived media at once, or late where it was asked to (`MockPictures`): every save
 * kept as a file is named (its probe filled in its size and type), with the previews made, if any.
 */
function announceMedia(
  lib: MockLibrary,
  ids: readonly ItemID[],
  isSized: (row: ItemRow) => boolean,
): void {
  const files = ids.filter((id) => hasOriginal(lib.tables.item.get(id)));
  if (files.length) lib.pictures.begin(files, (id) => !isSized(lib.tables.item.get(id) as ItemRow));
}

/** Names what became of these files, as the real core's ingest worker does as it goes. */
export function tellMedia(lib: MockLibrary, ids: readonly ItemID[], made: boolean): void {
  // One can have been undone, or deleted forever, since.
  const files = ids.filter((id) => hasOriginal(lib.tables.item.get(id)));
  if (!files.length) return;
  const previews = made && files.some((id) => hasPreview(lib.tables.item.get(id)));
  lib.mediaReady(files, previews ? ["thumbnail", "large"] : []);
}

// items.sheet -------------------------------------------------------------------

/** What a person sees an item called: `ItemNames` in the real core, for plain names alone. */
function sheetName(row: ItemRow): string | undefined {
  const own = {
    image: row.sourceTitle ?? row.fileName,
    gif: row.sourceTitle ?? row.fileName,
    video: row.fileName ?? row.sourceTitle,
    file: row.fileName ?? row.sourceTitle,
    note: row.note?.trim().split(/[\r\n]/)[0],
    url: row.url?.replace(/^https?:\/\/(www\.)?/, "").replace(/\/?([?#].*)?$/, ""),
    post: row.url?.replace(/^https?:\/\/(www\.)?/, "").replace(/\/?([?#].*)?$/, ""),
  }[row.kind];
  return clean(row.title ?? own)?.slice(0, SHEET_NAME_MAX);
}

function sheetShows(row: ItemRow): SheetShows {
  // A file Squurl cannot look into has its name to show, as a link and a note have.
  const named = row.kind === "file" || !hasOriginal(row);
  if (hasPreview(row)) return "picture";
  return named ? "words" : "unavailable";
}

/** The cursor is items.query's own behind the number reached: `s<number>.<cursor>`. */
function itemsSheet(ctx: Context, p: ParamsOf<"items.sheet">): ResultOf<"items.sheet"> {
  const { lib, client } = ctx;
  const rows: ItemRow[] = [];
  const missing: ItemID[] = [];
  let total: number;
  let reached = 0;
  let cursor: string | null = null;
  if (p.ids) {
    const beside = (["filter", "sort", "limit", "cursor"] as const).filter(
      (k) => p[k] !== undefined,
    );
    if (beside.length) {
      throw new MockError(
        "INVALID",
        "items.sheet: invalid request",
        undefined,
        beside.map((k) => ({ path: `$.params.${k}`, message: "not together with ids" })),
      );
    }
    for (const id of new Set(p.ids)) {
      const row = lib.tables.item.get(id);
      if (row) rows.push(row);
      else missing.push(id);
    }
    total = rows.length;
  } else {
    const { ids: _, numbers: __, maxSide: ___, ...query } = p;
    if (p.cursor) {
      const known = /^s(\d{1,9})\.(.+)$/.exec(p.cursor);
      if (!known) {
        throw new MockError("CURSOR_EXPIRED", "this cursor can no longer be used; query again");
      }
      reached = Number(known[1]);
      query.cursor = known[2];
    }
    const page = itemsQuery(ctx, { ...query, limit: p.limit ?? SHEET_ITEMS_MAX }, "items.sheet");
    for (const [id] of page.rows) rows.push(lib.tables.item.get(id) as ItemRow);
    total = page.total;
    if (page.cursor) cursor = `s${reached + rows.length}.${page.cursor}`;
  }
  const side = p.maxSide ?? SHEET_SIDE_DEFAULT;
  const withPath = client.kind === "agent" || client.kind === "cli";
  return {
    total,
    entries: rows.map((row, i): SheetEntry => {
      const name = sheetName(row);
      return {
        number: reached + i + 1,
        id: row.id,
        kind: row.kind,
        ...(name ? { name } : {}),
        plays: row.kind === "video" || row.kind === "gif" || (row.duration ?? 0) > 0,
        shows: sheetShows(row),
        ...(sheetShows(row) === "picture" ? { pictureVersion: pictureVersion(row) } : {}),
      };
    }),
    missing,
    // Nothing is drawn here: a stand-in size, about what so many rows take.
    picture: rows.length
      ? {
          width: side,
          height: Math.max(1, Math.round((side * Math.ceil(rows.length / 7)) / 8)),
          mime: "image/jpeg",
          byteSize: 1,
          ...(withPath ? { path: `${lib.root}/tmp/pictures/sheet.jpg` } : {}),
        }
      : null,
    cursor,
  };
}

/** The type the seeded saves, which have none, are kept as. */
const SEEDED_MIME: Partial<Record<ItemKind, string>> = {
  image: "image/jpeg",
  gif: "image/gif",
  video: "video/mp4",
};

function subjectsIn(
  lib: MockLibrary,
  command: CommandName,
  { id, crop }: ParamsOf<"items.subjects">,
): ResultOf<"items.subjects"> {
  if (crop && !fitsPicture(crop)) {
    throw new MockError("INVALID", `${command}: invalid request`, undefined, [
      { path: "$.params.crop", message: "a crop ends inside the picture" },
    ]);
  }
  const row = lib.tables.item.get(id);
  const { palette, analysis } = row ? lib.analysis.fields(row) : {};
  if (!row || !palette) return { state: analysis === "pending" ? "pending" : "none", subjects: [] };
  const inside = ({ at }: PictureSubject) =>
    !crop ||
    (at.x >= crop.x && at.x <= crop.x + crop.w && at.y >= crop.y && at.y <= crop.y + crop.h);
  return { state: "ready", subjects: (lib.subjects?.(row) ?? []).filter(inside) };
}

function itemsMedia(ctx: Context, p: ParamsOf<"items.media">): ResultOf<"items.media"> {
  const lib = ctx.lib;
  const media: MediaFile[] = [];
  const missing: ItemID[] = [];
  const pending: ItemID[] = [];
  // Host-side programs read the file themselves; nobody else gets a path.
  const withPath = ctx.client.kind === "agent" || ctx.client.kind === "cli";
  for (const id of p.ids) {
    const row = lib.tables.item.get(id);
    const original = p.variant === "original";
    const waits = original ? null : lib.pictures.waits(id);
    if (waits) {
      (waits === "pending" ? pending : missing).push(id);
      continue;
    }
    // An original is there unless it left the library; a preview stays when it does.
    if (original ? !hasOriginal(row) || row.originalGone : !hasPreview(row)) {
      missing.push(id);
      continue;
    }
    if (!row) continue;
    // A PDF's page is drawn at the size asked for; nothing else is made larger than it is.
    const long = Math.max(row.width, row.height);
    const edge = original ? long : LONG_EDGE[p.variant as "thumbnail"];
    const scale = row.kind === "file" ? edge / long : Math.min(1, edge / long);
    const width = original ? row.width : Math.max(1, Math.round(row.width * scale));
    const height = original ? row.height : Math.max(1, Math.round(row.height * scale));
    const mime = original
      ? (row.mime ?? SEEDED_MIME[row.kind] ?? "application/octet-stream")
      : "image/heic";
    const ext = mime.split("/")[1] ?? "bin";
    media.push({
      id,
      variant: p.variant,
      ...(withPath
        ? {
            path: original
              ? `${lib.root}/originals/${id}.${ext}`
              : `${lib.root}/derived/${id}/${p.variant}.heic`,
          }
        : {}),
      mime,
      width,
      height,
      byteSize:
        original && row.byteSize !== undefined ? row.byteSize : Math.ceil((width * height) / 8),
      pictureVersion: pictureVersion(row),
    });
  }
  return { media, missing, pending };
}

// Item state changes -------------------------------------------------------------

function itemState(
  field: "trashedAt" | "hiddenAt",
  set: boolean,
): (ctx: Context, p: ParamsOf<"items.trash">) => ResultOf<"items.trash"> {
  return (ctx, p) => {
    const unchanged: ItemID[] = [];
    const missing: ItemID[] = [];
    const write = (n: number) => sentence.itemState(ctx.command, n);
    const { value: changed, activityId } = ctx.write(write, (tx) => {
      let n = 0;
      for (const id of new Set(p.ids)) {
        const row = tx.get("item", id);
        if (!row) {
          missing.push(id);
          continue;
        }
        if ((row[field] !== undefined) === set) {
          unchanged.push(id);
          continue;
        }
        const { [field]: _old, ...rest } = row;
        // Who trashed it goes with trashedAt, named as the activity of this request names its client.
        if (field === "trashedAt") delete rest.trashedBy;
        const by = {
          clientId: ctx.client.id,
          clientName: ctx.client.name,
          clientKind: ctx.client.kind,
        };
        tx.put("item", id, {
          ...rest,
          ...(set ? { [field]: tx.now } : {}),
          ...(set && field === "trashedAt" ? { trashedBy: by } : {}),
          updatedAt: tx.now,
        } as ItemRow);
        n++;
      }
      return n;
    });
    return { changed, unchanged, missing, activityId };
  };
}

// Deleting forever ------------------------------------------------------------------

function deleteForever(
  ctx: Context,
  ids: ItemID[],
): { deleted: number; activityId: ActivityID | null } {
  const { activityId } = ctx.write(sentence.deleted(ctx.command, ids.length), (tx) => {
    for (const id of ids) deleteItemRows(ctx.lib, tx, id);
  });
  if (!activityId) return { deleted: 0, activityId: null };
  sealDeletion(ctx.lib, activityId, ids.length);
  return { deleted: ids.length, activityId };
}

function itemsDeleteForever(
  ctx: Context,
  p: ParamsOf<"items.deleteForever">,
): ResultOf<"items.deleteForever"> {
  const { trashed, notInTrash, missing } = sortIds(ctx.lib, p.ids);
  return { ...deleteForever(ctx, trashed), notInTrash, missing };
}

function itemsEmptyTrash(ctx: Context): ResultOf<"items.emptyTrash"> {
  return deleteForever(ctx, trashedIds(ctx.lib));
}

// History ------------------------------------------------------------------------

/** Rows that refer to an item, collection or tag the undo of `target` would delete. */
function dependentsOf(lib: MockLibrary, target: ActivityRow): { entity: Entity; key: string }[] {
  const own = new Set(target.ops.map((op) => `${op.entity}/${op.key}`));
  const removed = target.ops.filter((op) => !op.before && op.after);
  const out: { entity: Entity; key: string }[] = [];
  const add = (entity: Entity, key: string) => {
    if (!own.has(`${entity}/${key}`) && !out.some((o) => o.entity === entity && o.key === key)) {
      out.push({ entity, key });
    }
  };
  for (const op of removed) {
    const id = op.key;
    if (op.entity === "item") {
      for (const m of lib.tables.collection_item.forItem(id))
        add("collection_item", `${m.collectionId}/${id}`);
      for (const t of lib.tables.item_tag.forItem(id)) add("item_tag", `${id}/${t.tagId}`);
      for (const d of lib.tables.item_detail.forItem(id)) add("item_detail", `${id}/${d.id}`);
      for (const d of lib.tables.item_description.forItem(id))
        add("item_description", descriptionKey(d));
      for (const [k, r] of lib.tables.external_ref) if (r.itemId === id) add("external_ref", k);
    } else if (op.entity === "collection") {
      for (const [k] of lib.tables.collection_item.forOwner(id)) add("collection_item", k);
    } else if (op.entity === "tag") {
      for (const [k] of lib.tables.item_tag.forOwner(id)) add("item_tag", k);
    } else if (op.entity === "board") {
      for (const n of lib.tables.board_node.values()) if (n.boardId === id) add("board_node", n.id);
    }
  }
  return out;
}

/**
 * What was hung since on the things a move made, by anything but its own batch: a tag or a place on a
 * board given to an item of its, an item or a collection put into a collection of its. `on` names the
 * thing, as an undo's conflict does.
 */
function hungOn(
  lib: MockLibrary,
  target: ActivityRow,
  rows: readonly { entity: Entity; key: string }[],
): { row: { entity: Entity; key: string }; on: string }[] {
  const made = new Set(target.ops.filter((op) => !op.before && op.after).map((op) => op.key));
  const within = [...lib.tables.collection.values()]
    .filter((c) => c.parentId && made.has(c.parentId))
    .map((c) => ({ row: { entity: "collection" as const, key: c.id }, on: c.parentId as string }));
  const hung = rows.map((row) => {
    const node = row.entity === "board_node" ? lib.tables.board_node.get(row.key) : undefined;
    const ref = row.entity === "external_ref" ? lib.tables.external_ref.get(row.key) : undefined;
    const names = [node?.itemId, ref?.itemId, ...row.key.split("/")];
    // An item of the move's says more than the collection it is in.
    const on = names.filter((n) => n && made.has(n)).sort((a) => (a?.startsWith("itm") ? -1 : 1));
    return { row, on: on[0] ?? row.key };
  });
  const own = lib.tables.activities.filter((a) => a.batchId === target.batchId);
  return [...within, ...hung].filter(
    ({ row }) =>
      !own.some((a) =>
        a.ops.some((op) => op.entity === row.entity && op.key === row.key && op.after),
      ),
  );
}

/**
 * A move's activity without the tags it made that somebody renamed or gave to something else since:
 * they are words of the library's by now, and stay when the move is taken back.
 */
function withoutTagsInUse(lib: MockLibrary, target: ActivityRow): ActivityRow {
  if (target.command !== "moves.start") return target;
  const own = new Set(target.ops.map((op) => `${op.entity}/${op.key}`));
  const ops = target.ops.filter((op) => {
    if (op.entity !== "tag" || op.before) return true;
    const isSame = lib.tables.tag.get(op.key)?.rev === op.after?.rev;
    const items = [...lib.tables.item_tag.forOwner(op.key)];
    return isSame && items.every(([key]) => own.has(`item_tag/${key}`));
  });
  return ops.length === target.ops.length ? target : { ...target, ops };
}

/**
 * A move's activity without what went already with another part of the move, which was undone by
 * itself: what the move brought and an undo took away is no reason to keep the rest.
 */
function withoutWhatWent(lib: MockLibrary, target: ActivityRow): ActivityRow {
  if (commandUndone(lib, target) !== "moves.start") return target;
  const isOfTheMove = (by: ActivityRow | undefined): boolean => {
    let at = by;
    while (at?.command === "history.undo") {
      const { undoes }: ActivityRow = at;
      at = lib.tables.activities.find((a) => a.id === undoes);
      if (at?.batchId === target.batchId) return true;
    }
    return false;
  };
  const ops = target.ops.filter((op) => {
    if (op.before || lib.tables.table(op.entity).has(op.key as never)) return true;
    const last = lib.tables.activities.findLast((a) =>
      a.ops.some((o) => o.entity === op.entity && o.key === op.key),
    );
    return !isOfTheMove(last);
  });
  return ops.length === target.ops.length ? target : { ...target, ops };
}

/** The activity that last wrote a row, if any (seeded rows have none). */
function creatorOf(lib: MockLibrary, entity: Entity, key: string): ActivityRow | undefined {
  const acts = lib.tables.activities;
  for (let i = acts.length - 1; i >= 0; i--) {
    const a = acts[i] as ActivityRow;
    if (a.ops.some((op) => op.entity === entity && op.key === key && op.after && !isUpkeep(op, a)))
      return a;
  }
  return undefined;
}

/**
 * The command whose work undoing this activity takes back or, for an undo of an undo, does again.
 * Undefined when that activity is no longer kept: such an undo is refused as missing.
 */
function commandUndone(lib: MockLibrary, activity: ActivityRow): string | undefined {
  let at: ActivityRow | undefined = activity;
  while (at?.command === "history.undo") {
    const { undoes }: ActivityRow = at;
    at = lib.tables.activities.find((a) => a.id === undoes);
  }
  return at?.command;
}

/**
 * Refuses an undo, or a redo, of what this client could not have done itself: undoing takes the
 * scope of the command it takes back.
 */
function mayUndo(ctx: Context, command: string | undefined): void {
  if (command && isAboutBoards(command) && !ctx.lib.service.mayUseBoards(ctx.client)) {
    throw new MockError("SCOPE_DENIED", BOARDS_NOT_ALLOWED, { reason: "boards_not_allowed" });
  }
  const scope = command && commandsByName.get(command)?.scope;
  if (scope && !ctx.client.scopes.includes(scope)) {
    throw new MockError("SCOPE_DENIED", `undoing ${command} needs the ${scope} scope`, { scope });
  }
}

/** For a client that may not see boards: that something happened to one stays, not its name. */
function namingNoBoard(a: ActivityRow): ActivityRow {
  const about = [a.command, a.undoesCommand].some((c) => c && isAboutBoards(c));
  if (!about && !a.touched?.boardIds) return a;
  const { summary: _s, undoesSummary: _u, touched, ...rest } = a;
  if (!touched) return rest;
  const { boardIds: _b, ...others } = touched;
  return { ...rest, touched: others };
}

function historyUndo(ctx: Context, p: ParamsOf<"history.undo">): ResultOf<"history.undo"> {
  const lib = ctx.lib;
  const activities = lib.tables.activities;
  if (p.force && ctx.client.kind !== "app" && ctx.client.kind !== "cli") {
    throw new MockError("SCOPE_DENIED", `a ${ctx.client.kind} client cannot undo with force`, {
      reason: "force_not_allowed",
    });
  }
  let targets: ActivityRow[];
  if (p.target.kind === "activity") {
    const id = p.target.id;
    const target = mustGet(
      activities.find((a) => a.id === id),
      "activity",
      id,
    );
    if (target.undoneBy) {
      throw new MockError("CONFLICT", `activity ${id} is already undone`, {
        reason: "already_undone",
      });
    }
    targets = [target];
  } else {
    const id = p.target.id;
    const inBatch = new Set(activities.filter((a) => a.batchId === id).map((a) => a.id));
    // An undo of another activity in the batch cancels out with it (that one is skipped as
    // already undone), so undoing the batch never redoes what the batch itself took back.
    // A read is never undone: the batch's reads are skipped.
    targets = activities
      .filter(
        (a) => a.batchId === id && !a.undoneBy && !a.read && !(a.undoes && inBatch.has(a.undoes)),
      )
      .reverse();
    if (targets.length === 0 && !activities.some((a) => a.batchId === id && a.read))
      throw new MockError("NOT_FOUND", `no undoable activity in batch ${id}`, { id });
  }
  // Only the app and the CLI undo other clients' work or force (README, "Undo").
  if (ctx.client.kind !== "app" && ctx.client.kind !== "cli") {
    const inScope =
      p.target.kind === "batch" ? activities.filter((a) => a.batchId === p.target.id) : targets;
    const foreign = inScope.find((a) => a.clientId !== ctx.client.id);
    if (foreign) {
      throw new MockError("SCOPE_DENIED", `${foreign.id} belongs to another client`, {
        reason: "not_own_activity",
        activityId: foreign.id,
      });
    }
  }
  for (const a of targets) if (!a.read) mayUndo(ctx, commandUndone(lib, a));
  lib.sight.checkUndo(
    p.target.kind === "batch" ? activities.filter((a) => a.batchId === p.target.id) : targets,
  );
  if (targets.length === 0 || targets.some((a) => a.read)) {
    throw new MockError("CONFLICT", "a read changed nothing, so there is nothing to undo", {
      reason: "nothing_to_undo",
    });
  }
  const blocked = targets.find((a) => a.cannotUndo);
  if (blocked?.cannotUndo) {
    throw new MockError(
      "CONFLICT",
      blocked.cannotUndo === "deleted_forever"
        ? `${blocked.id} deleted items forever; it cannot be undone`
        : blocked.cannotUndo === "bring_in_again"
          ? `${blocked.id} took back a large move; bring the folder in again`
          : `${blocked.id} changed ${blocked.cannotUndo === "needs_deleted_board" ? "a board" : "an item"} that has since been deleted forever`,
      { reason: blocked.cannotUndo, activityId: blocked.id },
    );
  }
  // An undo (or an undo of an undo) of an activity the thirty-day rules removed would undo or
  // redo it: answered as for a missing activity.
  for (const target of targets) {
    for (let next = target.undoes; next; ) {
      const id: ActivityID = next;
      next = mustGet(
        activities.find((a) => a.id === id),
        "activity",
        id,
      ).undoes;
    }
  }
  const tx = new Tx(lib.tables, lib.now());
  const ranges: { target: ActivityRow; from: number; to: number; boards: BoardChange[] }[] = [];
  for (const undone of targets) {
    const target = withoutTagsInUse(lib, withoutWhatWent(lib, undone));
    const conflicts = undoConflicts(lib.tables, target);
    if (conflicts.length > 0) {
      // Never forceable: undo does not overwrite later edits.
      tx.rollback();
      throw new MockError(
        "CONFLICT",
        `records changed since ${target.id}: ${conflicts.slice(0, 5).join(", ")}`,
        { reason: "changed_since", activityId: target.id, ...changedOf(conflicts) },
      );
    }
    const dependents = dependentsOf(lib, target);
    // An item that goes takes nothing off a board, but it empties its places: that too is not
    // done over another client's work.
    const removedItems = target.ops.filter((op) => op.entity === "item" && !op.before && op.after);
    const places = removedItems
      .flatMap((op) => placesOf(lib, op.key))
      .map((key) => ({ entity: "board_node" as const, key }));
    const foreign = [...dependents, ...places].filter((d) => {
      const by = creatorOf(lib, d.entity, d.key);
      return by && by.clientId !== target.clientId && by.batchId !== target.batchId;
    });
    // What hangs on a thing a move brought is somebody's work on it, the mover's own too: a large
    // move cannot be done again, and that would be lost.
    const hung =
      target.command === "moves.start"
        ? hungOn(lib, target, [...dependents, ...places]).filter((h) => !foreign.includes(h.row))
        : [];
    if (hung[0]) {
      tx.rollback();
      throw new MockError("CONFLICT", `${hung[0].row.key} was added since ${target.id}`, {
        reason: "changed_since",
        activityId: target.id,
        ...changedOf([hung[0].on]),
      });
    }
    if (foreign.length > 0 && !p.force) {
      tx.rollback();
      throw new MockError(
        "CONFLICT",
        `others added to what ${target.id} would remove: ${foreign
          .slice(0, 5)
          .map((d) => `${d.entity}/${d.key}`)
          .join(", ")}`,
        { reason: "depends_on_later", activityId: target.id },
      );
    }
    const from = tx.ops.length;
    // The cascade: rows that hang off what the undo removes go first, in the same activity.
    for (const d of dependents) tx.delete(d.entity, d.key);
    // Its places empty. That is the core's doing, so the boards' rev rises and their date stays.
    const emptied = tx.ops.length;
    for (const op of removedItems) emptyPlaces(lib, tx, op.key as ItemID);
    settleBoards(tx, tx.ops.slice(emptied), false);
    const undoing = tx.ops.length;
    // What a frame held stays on the board when the undo takes the frame.
    for (const op of target.ops) {
      if (op.entity === "board_node" && !op.before && op.after) releaseHeld(lib, tx, op.key);
    }
    applyInverse(tx, target);
    if (!settlePlaces(tx, tx.ops.slice(undoing))) {
      tx.rollback();
      throw new MockError("CONFLICT", `the item ${target.id} would put back is gone`, {
        reason: "changed_since",
        activityId: target.id,
      });
    }
    const clashes = clash(lib.tables, tx.ops.slice(undoing));
    if (clashes) {
      tx.rollback();
      throw new MockError("CONFLICT", `the records were edited since: ${clashes}`, {
        reason: "changed_since",
        activityId: target.id,
      });
    }
    // Putting a thing back into a frame that has gone since may leave nothing to take back but
    // the board's own mark: then the undo changed nothing.
    tx.dropUnchanged("board_node", undoing);
    if (tx.ops.slice(undoing).every((op) => op.entity === "board" && isUpkeep(op, target))) {
      tx.discard(undoing);
    }
    settleBoards(tx, tx.ops.slice(undoing));
    const boards = boardChanges(lib, tx.ops.slice(from));
    ranges.push({ target: undone, from, to: tx.ops.length, boards });
  }
  try {
    checkRoom(lib, tx.ops);
    checkDetails(lib, tx.ops);
    checkSearches(lib, tx.ops);
  } catch (error) {
    tx.rollback();
    throw error;
  }
  if (tx.ops.length > 0) {
    try {
      lib.assertBatchOwner(ctx.client, ctx.batchId);
      if (touchesBoards(tx.ops)) {
        lib.boardAllowance.check(ctx.client, tx.now);
        lib.boardAllowance.take(ctx.client, tx.ops);
      }
    } catch (error) {
      tx.rollback();
      throw error;
    }
  }
  const undone: ActivityID[] = [];
  const created: ActivityID[] = [];
  const moved = targets.filter((a) => a.command === "moves.start");
  const touched = moved.reduce((n, a) => n + (a.touched?.items ?? 0), 0);
  const isLarge = p.target.kind === "batch" && touched > MOVE_WHOLE_MAX;
  if (p.target.kind === "batch" && moved.length > 0) lib.moves.stopFor(p.target.id);
  for (const { target, from, to, boards } of ranges) {
    if (from === to) continue;
    const ops = tx.ops.slice(from, to);
    const summary = sentence.undid(target.summary);
    const activity: ActivityRow = {
      id: lib.makeId<ActivityID>("act"),
      batchId: ctx.batchId,
      clientId: ctx.client.id,
      clientName: ctx.client.name,
      clientKind: ctx.client.kind,
      command: "history.undo",
      ...(summary === undefined ? {} : { summary }),
      touched: touchedBy(ops),
      at: tx.now,
      ops,
      undoes: target.id,
      undoesCommand: target.command,
      ...(target.summary === undefined ? {} : { undoesSummary: target.summary }),
      ...(isLarge && target.command === "moves.start" ? { cannotUndo: "bring_in_again" } : {}),
    };
    lib.record(activity, boards);
    target.undoneBy = activity.id;
    // Undoing an undo is a redo, and every link before it goes back to where it stood: what
    // `target` took back is in force again, what that one took back is undone by it again, and so
    // on to the first.
    let link = target;
    for (let undone = true; link.undoes; undone = !undone) {
      const before = activities.find((a) => a.id === link.undoes);
      if (!before) break;
      if (undone) delete before.undoneBy;
      else before.undoneBy = link.id;
      link = before;
    }
    undone.push(target.id);
    created.push(activity.id);
    const redone = activities.find((a) => a.id === target.undoes);
    if (redone?.command === "moves.start") lib.moves.broughtBack(redone.batchId);
  }
  if (p.target.kind === "batch" && moved.length > 0) {
    const gone = moved.flatMap((a) => a.ops).filter((op) => op.entity === "item" && !op.before);
    lib.moves.tookBack(p.target.id, gone.length, touched);
  }
  return { undone, activityIds: created };
}

// Sync ------------------------------------------------------------------------------

function syncChanges(ctx: Context, p: ParamsOf<"sync.changes">): ResultOf<"sync.changes"> {
  const lib = ctx.lib;
  const feed = lib.tables.feed;
  const latest = lib.tables.seq;
  const from = p.cursor?.seq ?? 0;
  // A cursor before a removed deletion marker has missed that deletion.
  if (p.cursor && (p.cursor.epoch !== lib.sight.epoch || from > latest || from < lib.feedFloor)) {
    throw new MockError("CURSOR_EXPIRED", "the change feed restarted; resync from scratch", {
      epoch: lib.sight.epoch,
    });
  }
  const limit = p.limit ?? 500;
  // Left out, every entity is included.
  const wanted = p.entities ? new Set<ChangeEntity>(p.entities) : undefined;
  const boards = lib.service.mayUseBoards(ctx.client);
  const asked = feed.filter(
    (c) =>
      c.seq > from &&
      c.entity !== "setting" &&
      (!wanted || wanted.has(c.entity)) &&
      (boards || (c.entity !== "board" && c.entity !== "board_node")) &&
      !(p.excludeOwn && c.clientId === ctx.client.id),
  );
  const page = asked.slice(0, limit);
  const hasMore = asked.length > limit;
  // A full page stops at its last change; otherwise everything up to the end was seen.
  const seq = hasMore ? (page.at(-1)?.seq ?? from) : latest;
  return {
    // An agent does not hear that something out of its sight changed.
    changes: page
      .filter((c) => !(lib.sight.seer === "agent" && lib.sight.hidesKey(c.key)))
      .map((c) => ({ ...c, entity: c.entity as ChangeEntity, at: iso(c.at) })),
    cursor: { epoch: lib.sight.epoch, seq },
    hasMore,
  };
}

type Details = Pick<
  ItemRow,
  "title" | "note" | "sourceUrl" | "sourceTitle" | "author" | "capturedAt"
>;
const DETAIL_KEYS = ["title", "note", "sourceUrl", "sourceTitle", "author", "capturedAt"] as const;

function syncUpsert(ctx: Context, p: ParamsOf<"sync.upsert">): ResultOf<"sync.upsert"> {
  const lib = ctx.lib;
  if (p.force && !ctx.client.scopes.includes("organize")) {
    throw new MockError("SCOPE_DENIED", "sync.upsert with force needs the organize scope", {
      scope: "organize",
    });
  }
  if (p.collectionId)
    mustGet(lib.tables.collection.get(p.collectionId), "collection", p.collectionId);
  const changesOthers = mayChangeItems(ctx);
  let changed = 0;
  const created: ItemID[] = [];
  const { value: outcomes, activityId } = ctx.write(
    () => sentence.imported(changed),
    (tx) =>
      p.records.map((record, index): UpsertOutcome => {
        const refKey = `${p.system}/${record.externalId}`;
        let described: ReturnType<typeof describe>;
        try {
          checkInput(ctx, record.input);
          if (record.input.kind === "url" && record.input.expect === "media") {
            throw new MockError(
              "INVALID",
              "sync.upsert never fetches; send expect link or the bytes",
            );
          }
          described = describe(record.input, ctx.client.kind !== "app");
        } catch (error) {
          if (!(error instanceof MockError)) throw error;
          const { code, message, details } = error;
          return {
            status: "failed",
            index,
            error: { code, message, ...(details ? { details } : {}) },
          };
        }
        const ref = tx.get("external_ref", refKey);
        // An item out of sight stays as it is and keeps its tie, so that the sync goes on with it when
        // it is in sight again.
        if (ref && lib.sight.seer === "agent" && lib.sight.hidesItem(ref.itemId)) {
          lib.sight.mayName(ref.itemId);
          return { status: "unchanged", index, id: ref.itemId };
        }
        let item = ref ? tx.get("item", ref.itemId) : undefined;
        // An item that was there is linked, and is not this record's to change.
        const link = (row: ItemRow, asSynced = true) =>
          tx.put("external_ref", refKey, {
            system: p.system,
            externalId: record.externalId,
            itemId: row.id,
            ...(record.externalUrl ? { url: record.externalUrl } : {}),
            clientId: ctx.client.id,
            syncedRev: asSynced ? row.rev : null,
            rev: 0,
          });
        const applyTags = (id: ItemID) => {
          for (const name of record.tags ?? [])
            tagItem(tx, id, ensureTag(ctx, tx, name).row.id, tagOrigin(ctx));
        };
        if (!item) {
          const found = findByContent(lib, described.contentKey);
          const isUnseen = found && lib.sight.seer === "agent" && lib.sight.hidesItem(found.id);
          const existing = isUnseen ? undefined : found;
          if (existing) {
            const other = [...lib.tables.external_ref.values()].find(
              (r) => r.itemId === existing.id && r.system === p.system,
            );
            if (other)
              return { status: "conflict", index, id: existing.id, reason: "linked_elsewhere" };
            item = existing; // adopt the item that already holds this content
          } else {
            const row = insertItem(ctx, tx, record.input);
            if (p.collectionId) addToCollection(lib, tx, p.collectionId, row.id);
            applyTags(row.id);
            link(row);
            changed++;
            created.push(row.id);
            return { status: "created", index, id: row.id };
          }
        }
        const wanted: Details = {};
        for (const k of DETAIL_KEYS)
          if (described[k] !== undefined) (wanted as Record<string, unknown>)[k] = described[k];
        const differs = DETAIL_KEYS.some((k) => wanted[k] !== undefined && wanted[k] !== item[k]);
        if (!differs) {
          if (!ref || ref.itemId !== item.id) link(item, changesOthers);
          return { status: "unchanged", index, id: item.id };
        }
        // An item this record never wrote (adopted by content) counts as edited here too, and for a
        // client that may only add, one that another client brought.
        const isOwn = changesOthers || ref?.clientId === ctx.client.id;
        if ((!ref || !isOwn || ref.syncedRev !== item.rev) && !p.force) {
          return { status: "conflict", index, id: item.id, reason: "edited_locally" };
        }
        const updated = tx.put("item", item.id, { ...item, ...wanted, updatedAt: tx.now });
        applyTags(updated.id);
        link(updated);
        changed++;
        return { status: "updated", index, id: item.id };
      }),
  );
  if (activityId) announceMedia(lib, created, isMeasuredAtOnce);
  return { outcomes, activityId };
}

/** An activity as an agent hears of it that sees `n` of the items it changed. */
function counting(a: ActivityRow, n: number): ActivityRow {
  const said = (text: string) =>
    /\d+ items?/.test(text) ? text.replace(/\d+ items?/, `${n} item${n === 1 ? "" : "s"}`) : text;
  return {
    ...a,
    ...(a.summary ? { summary: said(a.summary) } : {}),
    ...(a.undoesSummary ? { undoesSummary: said(a.undoesSummary) } : {}),
    ...(a.touched ? { touched: { ...a.touched, items: n } } : {}),
    ...(a.deleted !== undefined ? { deleted: n } : {}),
  };
}

// The table -------------------------------------------------------------------------

export const handlers: Handlers = {
  "library.info": (ctx) => {
    const lib = ctx.lib;
    let itemCount = 0;
    let hiddenCount = 0;
    let trashCount = 0;
    for (const r of lib.tables.item.values()) {
      const isOut = lib.sight.hidesItem(r.id);
      if (isOut && lib.sight.seer === "agent") continue;
      if (r.trashedAt !== undefined) trashCount++;
      else if (r.hiddenAt !== undefined) hiddenCount++;
      else if (!isOut) itemCount++;
    }
    return {
      id: lib.id,
      name: lib.name,
      createdAt: iso(lib.createdAt),
      apiVersion: lib.apiVersion,
      itemCount,
      hiddenCount,
      trashCount,
      collectionCount: [...lib.tables.collection.keys()].filter(
        (id) => !lib.sight.hidesCollection(id),
      ).length,
      tagCount: [...lib.tables.tag.keys()].filter(
        (id) => !lib.sight.hidesTag(id) && !lib.sight.hidesEmptyTag(id),
      ).length,
      analysisPendingCount: lib.analysis.pendingCount(),
      latestCursor: { epoch: lib.sight.epoch, seq: lib.tables.seq },
      caller: {
        id: ctx.client.id,
        name: ctx.client.name,
        kind: ctx.client.kind,
        scopes: [...ctx.client.scopes],
      },
      // For the app alone: nobody else can do anything about it.
      ...(ctx.client.kind === "app" ? { backup: lib.backup } : {}),
    };
  },

  "library.colors": (ctx, { filter = {} }) => {
    const palettes: PaletteEntry[][] = [];
    const text = queryWords(filter.text);
    const batch = batchItems(ctx.lib, filter);
    for (const row of ctx.lib.tables.item.values()) {
      if (!matches(ctx.lib, row, filter, text, batch)) continue;
      const { palette } = ctx.lib.analysis.fields(row);
      if (palette) palettes.push(palette);
    }
    return { colors: libraryColors(palettes) };
  },
  "items.query": itemsQuery,
  "items.runs": ({ lib }, { filter = {} }) => {
    const text = queryWords(filter.text);
    const batch = batchItems(lib, filter);
    const found = [...lib.tables.item.values()].filter((r) => matches(lib, r, filter, text, batch));
    return {
      runs: runsOf(found).map(({ rows, app }) => ({
        rows: rows.map((row) => layoutRow(lib, row)),
        ...(app ? { app } : {}),
      })),
    };
  },

  "items.get": (ctx, p) => {
    const items: Item[] = [];
    const missing: ItemID[] = [];
    for (const id of p.ids) {
      const row = ctx.lib.tables.item.get(id);
      if (row) items.push(itemView(ctx.lib, row));
      else missing.push(id);
    }
    if (!p.boards || !ctx.lib.service.mayUseBoards(ctx.client)) return { items, missing };
    return { items, missing, boards: boardsHolding(ctx.lib, new Set(items.map((i) => i.id))) };
  },

  "items.add": itemsAdd,
  "items.amendSave": amendSave,

  "collections.fileFacts": ({ lib, client }, p) => {
    lib.moves.personOnly(client);
    return fileFacts(lib, p);
  },
  "collections.saveFile": ({ lib, client }, p) => {
    lib.moves.personOnly(client);
    const { saved, result } = saveFile(lib, p);
    if (!lib.moves.write(p.path, saved, p.replace === true))
      throw new MockError("CONFLICT", "There is a file of this name.", { reason: "exists" });
    return result;
  },

  "moves.look": ({ lib, client }, p) => lib.moves.look(client, p),
  "moves.start": ({ lib, client }, p) => lib.moves.start(client, p),
  "moves.stop": ({ lib, client }, p) => lib.moves.stop(client, p),
  "moves.list": ({ lib, client }) => lib.moves.list(client),
  "moves.files": ({ lib, client }, p) => lib.moves.files(client, p),
  "items.media": itemsMedia,
  "items.sheet": itemsSheet,
  // The mock reads no pixels: a part has the colors of its whole picture.
  "items.partColors": ({ lib }, p) => ({
    parts: p.parts.map(({ id, crop }, i): PartColors => {
      if (crop && !fitsPicture(crop)) {
        throw new MockError("INVALID", "items.partColors: invalid request", undefined, [
          { path: `$.params.parts[${i}].crop`, message: "a crop ends inside the picture" },
        ]);
      }
      const row = lib.tables.item.get(id);
      const { palette, analysis } = row ? lib.analysis.fields(row) : {};
      if (palette) return { id, state: "ready", palette };
      return { id, state: analysis === "pending" ? "pending" : "none", palette: [] };
    }),
  }),
  // The mock looks at no pixels: it knows the things in the pictures it was told of.
  "items.subjects": ({ lib }, p) => subjectsIn(lib, "items.subjects", p),
  "items.cutout": ({ lib, client }, p) => {
    if (!lib.tables.item.has(p.id)) {
      throw new MockError("NOT_FOUND", `item ${p.id} does not exist`, { id: p.id });
    }
    const { subjects } = subjectsIn(lib, "items.cutout", p);
    const on = (s: PictureSubject) =>
      !p.at ||
      p.at.some(
        ({ x, y }) =>
          x >= s.crop.x && x <= s.crop.x + s.crop.w && y >= s.crop.y && y <= s.crop.y + s.crop.h,
      );
    const wanted = subjects.filter(on);
    if (wanted.length === 0) {
      throw new MockError("CONFLICT", "nothing in this picture stands out", {
        reason: "no_subject",
      });
    }
    const row = lib.tables.item.get(p.id);
    const { width, height } = row ? lib.sizeOf(row) : { width: 1, height: 1 };
    const x = Math.min(...wanted.map((s) => s.crop.x));
    const y = Math.min(...wanted.map((s) => s.crop.y));
    const crop = {
      x,
      y,
      w: Math.max(...wanted.map((s) => s.crop.x + s.crop.w)) - x,
      h: Math.max(...wanted.map((s) => s.crop.y + s.crop.h)) - y,
    };
    return {
      width: Math.max(1, Math.round(width * crop.w)),
      height: Math.max(1, Math.round(height * crop.h)),
      bytes: 1,
      crop,
      ...(client.kind === "agent" || client.kind === "cli"
        ? { path: `${lib.root}/tmp/pictures/${p.id}.png` }
        : {}),
    };
  },
  "items.imageText": (ctx, p) => {
    const result: ResultOf<"items.imageText"> = { texts: [], pending: [], none: [], missing: [] };
    for (const id of p.ids) {
      if (!ctx.lib.tables.item.has(id)) {
        result.missing.push(id);
        continue;
      }
      const answer = ctx.lib.analysis.answer(id);
      if (answer === "pending") result.pending.push(id);
      else if (answer === "none") result.none.push(id);
      else result.texts.push(answer);
    }
    return result;
  },

  "items.pages": (ctx, p) => {
    const kept = ctx.lib.pages.of(mustGet(ctx.lib.tables.item.get(p.id), "item", p.id));
    const count = kept?.sizes.length ?? 0;
    const from = p.from ?? 1;
    const result: ResultOf<"items.pages"> = {
      state: kept?.state ?? "none",
      count,
      sizes: [],
      textPages: kept?.textDone ? kept.words.length : 0,
      textDone: kept?.textDone ?? true,
    };
    for (let page = from; page <= count; page++) {
      const size = kept?.sizes[page - 1];
      const last = result.sizes.at(-1);
      if (!size || (last?.width === size.width && last.height === size.height)) continue;
      if (result.sizes.length === PAGE_SIZES_MAX) {
        result.next = page;
        break;
      }
      result.sizes.push({ page, ...size });
    }
    return result;
  },

  "items.pageText": (ctx, p) => {
    const kept = ctx.lib.pages.of(mustGet(ctx.lib.tables.item.get(p.id), "item", p.id));
    const result: ResultOf<"items.pageText"> = {
      texts: [],
      none: [],
      pending: [],
      beyond: [],
      missing: [],
    };
    for (const page of p.pages) {
      const words = kept?.words[page - 1];
      if (!kept || page > kept.sizes.length) result.missing.push(page);
      else if (!kept.textDone) result.pending.push(page);
      else if (!words) result.beyond.push(page);
      else if (!words.text) result.none.push(page);
      else result.texts.push({ page, ...words });
    }
    return result;
  },

  "items.matches": (ctx, p) => {
    const lib = ctx.lib;
    const query = queryWords(p.text) ?? [];
    const result: ResultOf<"items.matches"> = { matches: [], missing: [] };
    for (const id of p.ids) {
      const row = lib.tables.item.get(id);
      if (!row) {
        result.missing.push(id);
        continue;
      }
      const tags = lib.tables.item_tag.forItem(row.id);
      const read = lib.analysis.searchText(row.id);
      const details = detailsOf(lib, row.id);
      const texts: [MatchField, (string | undefined)[]][] = [
        ["title", [row.title]],
        ["note", [row.note]],
        ["author", [row.author]],
        ["fileName", [row.fileName]],
        ["source", [row.sourceTitle, row.sourceUrl]],
        ["url", [row.url]],
        ["tag", tags.map((t) => (lib.tables.tag.get(t.tagId) as TagRow).name)],
        ["imageText", [read]],
        ["label", lib.analysis.searchLabels(row.id)],
        ["pageText", lib.pages.words(row)],
        ["detail", details.map((d) => d.words)],
      ];
      const match: ItemMatch = { id, fields: [] };
      for (const [field, own] of texts) {
        if (!own.some((text) => firstMatch(query, text))) continue;
        match.fields.push(field);
        const at = field === "imageText" && read ? firstMatch(query, read) : undefined;
        if (read && at) match.imageTextSnippet = snippet(read, at);
        const page = field === "pageText" ? pageToOpen(query, lib.pages.words(row)) : undefined;
        if (page) match.page = page;
        const detail = field === "detail" ? detailMatch(query, details) : undefined;
        if (detail) match.detail = detail;
      }
      const description = descriptionMatch(query, lib, row.id);
      if (description) {
        match.fields.push("description");
        match.description = description;
      }
      result.matches.push(match);
    }
    return result;
  },

  "items.similar": (ctx, p) => {
    const lib = ctx.lib;
    const start = mustGet(lib.tables.item.get(p.id), "item", p.id);
    const own = lib.analysis.fields(start);
    if (own.analysis === "pending") return { rows: [], distances: [], state: "pending" };
    if (!own.palette) return { rows: [], distances: [], state: "none" };
    return nearestTo(lib, own.palette, start.id, p, (row) => row.id !== start.id);
  },

  "items.likePicture": (ctx, p) => {
    const { lib, client } = ctx;
    if (client.kind !== "app")
      throw new MockError("SCOPE_DENIED", "only the app asks for a picture that is not saved", {
        reason: "app_only",
      });
    const known = p.picture.kind === "look" ? lookOf(p.picture.look) : null;
    const read = p.picture.kind === "look" ? null : describeIn(ctx, asInput(p.picture));
    if (read && !read.mime?.startsWith("image/")) return { rows: [], distances: [], state: "none" };
    const key = known ?? read?.contentKey ?? "";
    // The same picture has the look the library's own reading gave it.
    const same = [...lib.tables.item.values()].find((row) => row.contentKey === key);
    const palette = (same && lib.analysis.fields(same).palette) ?? lib.analysis.paletteOf(key);
    const { rows, distances, ...found } = nearestTo(lib, palette, same?.id, p, () => true);
    const at = same ? rows.findIndex(([id]) => id === same.id) : -1;
    return {
      rows,
      distances,
      ...found,
      ...(at === 0 && same ? { same: same.id } : {}),
      look: bytesBase64(textBytes(key)),
      ...(read ? { preview: PREVIEW } : {}),
    };
  },

  "items.update": (ctx, p) => {
    const lib = ctx.lib;
    const row = mustGet(lib.tables.item.get(p.id), "item", p.id);
    checkRev(row.rev, p.expectedRev);
    const bare = p.picture === null && isPage(row);
    const only = Object.keys(p).every((k) => k === "id" || k === "expectedRev" || k === "picture");
    const { activityId } = ctx.write(
      bare && only ? sentence.removedPicture() : sentence.edited(),
      (tx) => {
        const next: ItemRow = { ...row };
        if (bare) {
          for (const k of ["mime", "byteSize", "color"] as const) delete next[k];
          next.width = 0;
          next.height = 0;
        }
        for (const k of ["title", "note", "sourceUrl", "sourceTitle", "author"] as const) {
          const v = p[k];
          if (v === undefined) continue;
          const c = clean(v);
          if (c === undefined) delete next[k];
          else next[k] = c;
        }
        if (p.capturedAt === null) delete next.capturedAt;
        else if (p.capturedAt !== undefined) next.capturedAt = Date.parse(p.capturedAt);
        const { updatedAt: _a, rev: _b, ...before } = row;
        const { updatedAt: _c, rev: _d, ...after } = next;
        if (JSON.stringify(before) !== JSON.stringify(after))
          tx.put("item", row.id, { ...next, updatedAt: tx.now });
      },
    );
    return { item: itemView(lib, lib.tables.item.get(p.id) as ItemRow), activityId };
  },

  "items.fetchPicture": (ctx, { id }) => {
    onlyTheApp(ctx);
    const row = mustGet(ctx.lib.tables.item.get(id), "item", id);
    if ((row.kind !== "url" && row.kind !== "post") || !row.url) {
      throw new MockError("INVALID", "this item is not a link", { reason: "not_a_link" });
    }
    if (isPage(row)) return { picture: "kept", titled: false, activityId: null };
    const visited = fakeVisit(row.url);
    if (visited.page === "failed") {
      return { picture: "failed", titled: false, error: visited.error, activityId: null };
    }
    const { picture } = visited;
    const bytes = typeof picture === "object" && "bytes" in picture ? picture.bytes : undefined;
    const facts = pictureFacts(bytes);
    const title = row.title === undefined ? visited.title : undefined;
    const { activityId } = ctx.write(
      facts ? sentence.addedPictures(0, 1) : sentence.edited(),
      (tx) => {
        if (!facts && !title) return;
        const given = { ...row, ...facts, ...(title ? { title } : {}), updatedAt: tx.now };
        const put = tx.put("item", id, given);
        if (facts) ctx.lib.analysis.begin(put, bytes);
      },
    );
    return {
      picture: facts ? "added" : picture === "none" ? "none" : "unusable",
      titled: title !== undefined,
      ...(typeof picture === "object" && "error" in picture ? { error: picture.error } : {}),
      activityId,
    };
  },
  // A visit of the mock is over before another request is heard.
  "items.stopPictures": (ctx) => {
    onlyTheApp(ctx);
    return { stopped: 0 };
  },

  "items.trash": itemState("trashedAt", true),
  "items.restore": itemState("trashedAt", false),
  "items.deleteForever": itemsDeleteForever,
  "items.emptyTrash": itemsEmptyTrash,
  "items.hide": itemState("hiddenAt", true),
  "items.unhide": itemState("hiddenAt", false),

  "collections.list": (ctx) => {
    const rows = [...ctx.lib.tables.collection.values()];
    const byPos = (a: CollectionRow, b: CollectionRow) =>
      a.position - b.position || (a.id < b.id ? -1 : 1);
    const out: Collection[] = [];
    for (const top of rows.filter((r) => !r.parentId).sort(byPos)) {
      out.push(collectionView(ctx.lib, top));
      for (const child of rows.filter((r) => r.parentId === top.id).sort(byPos)) {
        out.push(collectionView(ctx.lib, child));
      }
    }
    const { sight } = ctx.lib;
    const to = savesTo(ctx.lib);
    const isApp = ctx.client.kind === "app";
    const hidden = out.filter(
      (c) => sight.hidesCollection(c.id) && (isApp || (sight.seer === "person" && c.id === to?.id)),
    );
    return {
      collections: out.filter((c) => !sight.hidesCollection(c.id)),
      ...(hidden.length > 0 ? { hidden } : {}),
      ...(to ? { savesTo: to.id } : {}),
    };
  },

  "collections.create": (ctx, p) => {
    const lib = ctx.lib;
    const name = clean(p.name);
    if (!name) throw new MockError("INVALID", "collection name is empty");
    if (p.parentId) {
      const parent = mustGet(lib.tables.collection.get(p.parentId), "collection", p.parentId);
      if (parent.parentId)
        throw new MockError("CONFLICT", "this collection cannot be put there", {
          reason: "nesting",
        });
    }
    const id = lib.makeId<CollectionID>("col");
    const { activityId } = ctx.write(sentence.createdCollection(name), (tx) => {
      let position = 0;
      for (const c of lib.tables.collection.values()) {
        if (c.parentId === p.parentId) position = Math.max(position, c.position);
      }
      tx.put("collection", id, {
        id,
        name,
        ...(p.parentId ? { parentId: p.parentId } : {}),
        position: position + 1,
        ...(p.color ? { color: p.color } : {}),
        createdAt: tx.now,
        updatedAt: tx.now,
        rev: 0,
      });
    });
    return {
      collection: collectionView(lib, lib.tables.collection.get(id) as CollectionRow),
      activityId,
    };
  },

  "collections.update": (ctx, p) => {
    const lib = ctx.lib;
    const row = mustGet(lib.tables.collection.get(p.id), "collection", p.id);
    checkRev(row.rev, p.expectedRev);
    const next: CollectionRow = { ...row };
    if (p.name !== undefined) {
      const name = clean(p.name);
      if (!name) throw new MockError("INVALID", "collection name is empty");
      next.name = name;
    }
    if (p.parentId === null) delete next.parentId;
    else if (p.parentId !== undefined) {
      const parent = mustGet(lib.tables.collection.get(p.parentId), "collection", p.parentId);
      const hasChildren = [...lib.tables.collection.values()].some((c) => c.parentId === row.id);
      if (parent.id === row.id || parent.parentId || hasChildren) {
        throw new MockError("CONFLICT", "this collection cannot be put there", {
          reason: "nesting",
        });
      }
      next.parentId = parent.id;
    }
    if (p.color === null) delete next.color;
    else if (p.color !== undefined) next.color = p.color;
    if (p.coverItemId === null) delete next.coverItemId;
    else if (p.coverItemId !== undefined) {
      mustGet(lib.tables.item.get(p.coverItemId), "item", p.coverItemId);
      next.coverItemId = p.coverItemId;
    }
    if (p.position !== undefined) next.position = lib.sight.position(p.position, next.parentId);
    const { activityId } = ctx.write(sentence.editedCollection(next.name), (tx) => {
      const { updatedAt: _a, rev: _b, ...before } = row;
      const { updatedAt: _c, rev: _d, ...after } = next;
      if (JSON.stringify(before) !== JSON.stringify(after))
        tx.put("collection", row.id, { ...next, updatedAt: tx.now });
    });
    return {
      collection: collectionView(lib, lib.tables.collection.get(p.id) as CollectionRow),
      activityId,
    };
  },

  "collections.saveHere": ({ lib, ...ctx }, { id }) => {
    const to = id ? mustGet(lib.tables.collection.get(id), "collection", id) : undefined;
    const { activityId } = ctx.write(sentence.savesTo(to?.name), (tx) => {
      // What was set, also when that collection is deleted: the Inbox then holds after an undo.
      if (lib.tables.setting.get(SAVES_TO)?.collectionId !== to?.id)
        tx.put("setting", SAVES_TO, { ...(to ? { collectionId: to.id } : {}), rev: 0 });
    });
    return { ...(to ? { savesTo: named(to) } : {}), activityId };
  },

  "collections.hide": (ctx, { id }) => {
    const { lib } = ctx;
    const row = mustGet(lib.tables.collection.get(id), "collection", id);
    const inside = [...lib.tables.collection.values()].filter((c) => c.parentId === id);
    const { activityId } = ctx.write(sentence.hidCollection(row.name), (tx) => {
      if (row.hiddenAt === undefined)
        tx.put("collection", id, { ...row, hiddenAt: tx.now, updatedAt: tx.now });
    });
    const held = new Set(
      [id, ...inside.map((c) => c.id)].flatMap((c) =>
        lib.tables.collection_item.forOwner(c).map(([, m]) => m.itemId),
      ),
    );
    let items = 0;
    let staying = 0;
    const where = new Map<CollectionID, number>();
    for (const itemId of held) {
      const item = lib.tables.item.get(itemId);
      if (!item || item.trashedAt !== undefined || item.hiddenAt !== undefined) continue;
      items++;
      if (lib.sight.hidesItem(itemId)) continue;
      staying++;
      for (const { collectionId } of lib.tables.collection_item.forItem(itemId))
        if (!lib.sight.hidesCollection(collectionId))
          where.set(collectionId, (where.get(collectionId) ?? 0) + 1);
    }
    const holding = [...where]
      .sort(([a, n], [b, m]) => m - n || (a < b ? -1 : 1))
      .slice(0, 3)
      .map(([c]) => named(lib.tables.collection.get(c) as CollectionRow));
    return {
      collection: collectionView(lib, lib.tables.collection.get(id) as CollectionRow),
      items,
      ...(staying > 0 ? { stay: { items: staying, collections: holding } } : {}),
      activityId,
    };
  },

  "collections.unhide": (ctx, { id }) => {
    const { lib } = ctx;
    const row = mustGet(lib.tables.collection.get(id), "collection", id);
    const { activityId } = ctx.write(sentence.unhidCollection(row.name), (tx) => {
      const { hiddenAt, ...rest } = row;
      if (hiddenAt !== undefined) tx.put("collection", id, { ...rest, updatedAt: tx.now });
    });
    return {
      collection: collectionView(lib, lib.tables.collection.get(id) as CollectionRow),
      activityId,
    };
  },

  "collections.reorder": (ctx, p) => {
    const lib = ctx.lib;
    if (p.parentId !== undefined) {
      mustGet(lib.tables.collection.get(p.parentId), "collection", p.parentId);
    }
    const level = lib.sight.level(p.parentId);
    const named = new Set(p.ids);
    if (
      named.size !== p.ids.length ||
      level.length !== p.ids.length ||
      level.some((c) => !named.has(c.id))
    ) {
      throw new MockError("CONFLICT", "ids are not exactly that level’s collections", {
        reason: "siblings_changed",
      });
    }
    // One out of sight keeps its place among them.
    const next = p.ids.values();
    const ids = [...lib.tables.collection.values()]
      .filter((c) => c.parentId === p.parentId)
      .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1))
      .map((c) => (named.has(c.id) ? (next.next().value as CollectionID) : c.id));
    const { activityId } = ctx.write(sentence.reorderedCollections(), (tx) => {
      ids.forEach((id, i) => {
        const row = lib.tables.collection.get(id) as CollectionRow;
        if (row.position !== i + 1) {
          tx.put("collection", id, { ...row, position: i + 1, updatedAt: tx.now });
        }
      });
    });
    return { activityId };
  },

  "collections.delete": (ctx, p) => {
    const lib = ctx.lib;
    const row = mustGet(lib.tables.collection.get(p.id), "collection", p.id);
    const inside = [...lib.tables.collection.values()].filter((c) => c.parentId === row.id);
    // A hidden one inside stays, at the top level and still hidden: nobody asked to see its items.
    const kept = inside.filter((c) => c.hiddenAt !== undefined);
    const ids = [row.id, ...inside.filter((c) => !kept.includes(c)).map((c) => c.id)];
    const { activityId } = ctx.write(sentence.deletedCollection(row.name), (tx) => {
      for (const id of ids) {
        for (const [key] of lib.tables.collection_item.forOwner(id)) {
          tx.delete("collection_item", key);
        }
      }
      let last = Math.max(
        ...[...lib.tables.collection.values()].map((c) => (c.parentId ? 0 : c.position)),
      );
      for (const { parentId: _, ...c } of kept)
        tx.put("collection", c.id, { ...c, position: ++last, updatedAt: tx.now });
      for (const id of [...ids].reverse()) tx.delete("collection", id);
    });
    return { deletedIds: ids, activityId: activityId as ActivityID };
  },

  "collections.addItems": (ctx, p) => {
    const lib = ctx.lib;
    const col = mustGet(lib.tables.collection.get(p.id), "collection", p.id);
    const missing: ItemID[] = [];
    let alreadyPresent = 0;
    const write = (n: number) => sentence.added(n, col.name);
    const { value: added, activityId } = ctx.write(write, (tx) => {
      let n = 0;
      for (const id of new Set(p.itemIds)) {
        if (!lib.tables.item.has(id)) missing.push(id);
        else if (addToCollection(lib, tx, col.id, id)) n++;
        else alreadyPresent++;
      }
      return n;
    });
    return { added, alreadyPresent, missing, activityId };
  },

  "collections.removeItems": (ctx, p) => {
    const lib = ctx.lib;
    const col = mustGet(lib.tables.collection.get(p.id), "collection", p.id);
    let notPresent = 0;
    const write = (n: number) => sentence.removedFrom(n, col.name);
    const { value: removed, activityId } = ctx.write(write, (tx) => {
      let n = 0;
      for (const id of new Set(p.itemIds)) {
        const key = `${col.id}/${id}`;
        if (tx.get("collection_item", key)) {
          tx.delete("collection_item", key);
          n++;
        } else notPresent++;
      }
      return n;
    });
    return { removed, notPresent, activityId };
  },

  "tags.list": (ctx) => ({
    tags: [...ctx.lib.tables.tag.values()]
      .filter((t) => !ctx.lib.sight.hidesTag(t.id) && !ctx.lib.sight.hidesEmptyTag(t.id))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
      .map((t) => tagView(ctx.lib, t)),
  }),

  "tags.add": (ctx, p) => {
    const lib = ctx.lib;
    if (!p.itemIds.some((id) => lib.tables.item.has(id))) {
      const missing = [...new Set(p.itemIds)];
      throw new MockError("NOT_FOUND", "none of the items exist; no tag was created", { missing });
    }
    const missing: ItemID[] = [];
    let alreadyTagged = 0;
    let created = false;
    let tagId: TagID | undefined;
    // One it does not know of is new to an agent, by the name it gave.
    let newAs: Pick<Tag, "name" | "createdAt"> | undefined;
    const write = ({ n, name }: { n: number; name: string }) => sentence.tagged(n, name);
    const { value, activityId } = ctx.write(write, (tx) => {
      const tag = ensureTag(ctx, tx, p.name);
      const { sight } = lib;
      const isUnseen =
        sight.seer === "agent" &&
        !tag.created &&
        (sight.hidesTag(tag.row.id) || sight.hidesEmptyTag(tag.row.id));
      if (isUnseen) newAs = { name: clean(p.name) ?? tag.row.name, createdAt: iso(tx.now) };
      created = tag.created || isUnseen;
      tagId = tag.row.id;
      let n = 0;
      for (const id of new Set(p.itemIds)) {
        if (!lib.tables.item.has(id)) missing.push(id);
        else if (tagItem(tx, id, tag.row.id, tagOrigin(ctx), p.confidence)) n++;
        else alreadyTagged++;
      }
      return { n, name: newAs?.name ?? tag.row.name };
    });
    const added = value.n;
    const tag = lib.tables.tag.get(tagId as TagID) as TagRow;
    const { color, ...view } = tagView(lib, tag);
    const said = newAs ? { ...view, ...newAs } : { ...view, ...(color ? { color } : {}) };
    return { tag: said, created, added, alreadyTagged, missing, activityId };
  },

  "tags.remove": (ctx, p) => {
    const lib = ctx.lib;
    const tag = mustGet(lib.tables.tag.get(p.id), "tag", p.id);
    let notTagged = 0;
    const write = (n: number) => sentence.untagged(n, tag.name);
    const { value: removed, activityId } = ctx.write(write, (tx) => {
      let n = 0;
      for (const id of new Set(p.itemIds)) {
        const key = `${id}/${tag.id}`;
        if (tx.get("item_tag", key)) {
          tx.delete("item_tag", key);
          n++;
        } else notTagged++;
      }
      return n;
    });
    return { removed, notTagged, activityId };
  },

  "tags.rename": (ctx, p) => {
    const lib = ctx.lib;
    const tag = mustGet(lib.tables.tag.get(p.id), "tag", p.id);
    const name = clean(p.name);
    if (!name) throw new MockError("INVALID", "tag name is empty");
    for (const other of lib.tables.tag.values()) {
      if (other.id !== tag.id && tagKey(other.name) === tagKey(name)) {
        throw new MockError("CONFLICT", `a tag named ${other.name} exists`, {
          reason: "name_taken",
          existingId: other.id,
        });
      }
    }
    const { activityId } = ctx.write(sentence.renamedTag(tag.name, name), (tx) => {
      tx.put("tag", tag.id, { ...tag, name });
    });
    return { tag: tagView(lib, lib.tables.tag.get(tag.id) as TagRow), activityId };
  },

  "tags.update": (ctx, p) => {
    const lib = ctx.lib;
    const tag = mustGet(lib.tables.tag.get(p.id), "tag", p.id);
    checkRev(tag.rev, p.expectedRev);
    let activityId: ActivityID | null = null;
    if (p.color !== undefined) {
      const { color: _old, ...rest } = tag;
      const next: TagRow = p.color === null ? rest : { ...rest, color: p.color };
      activityId = ctx.write(sentence.editedTag(tag.name), (tx) => {
        tx.put("tag", tag.id, next);
      }).activityId;
    }
    return { tag: tagView(lib, lib.tables.tag.get(tag.id) as TagRow), activityId };
  },

  "tags.delete": (ctx, p) => {
    const lib = ctx.lib;
    const tag = mustGet(lib.tables.tag.get(p.id), "tag", p.id);
    const { value: untagged, activityId } = ctx.write(sentence.deletedTag(tag.name), (tx) => {
      // An agent takes it off what it sees; the tag stays on the rest.
      const on = lib.tables.item_tag.forOwner(tag.id);
      const seen = on.filter(
        ([, t]) => lib.sight.seer === "person" || !lib.sight.hidesItem(t.itemId),
      );
      for (const [key] of seen) tx.delete("item_tag", key);
      if (seen.length === on.length) tx.delete("tag", tag.id);
      return seen.length;
    });
    return { untagged, activityId: activityId as ActivityID };
  },

  "view.set": ({ lib, client }, p) => {
    if (client.kind !== "app")
      throw new MockError("SCOPE_DENIED", "only the app says what is open", { reason: "app_only" });
    lib.view.set(client, p);
    return {};
  },
  "view.get": (ctx, p) =>
    ctx.lib.view.get(ctx, p, ctx.lib.service.mayUseBoards(ctx.client), (query) =>
      itemsQuery(ctx, { ...query, limit: Number.MAX_SAFE_INTEGER }).rows.map(([id]) => id),
    ),

  "history.list": (ctx, p) => {
    const limit = p.limit ?? 50;
    const rows = ctx.lib.tables.activities
      .filter(
        (a) =>
          (!p.batchId || a.batchId === p.batchId) &&
          (!p.clientId || a.clientId === p.clientId) &&
          (!p.before || a.id < p.before) &&
          !(p.changes && a.read) &&
          !(ctx.lib.sight.seer === "agent" && ctx.lib.sight.hidesActivity(a)),
      )
      .sort((a, b) => (a.id < b.id ? 1 : -1));
    const byId = new Map(ctx.lib.tables.activities.map((a) => [a.id, a]));
    // Who undid an activity and when is read from the undo's own row; nothing more is stored.
    const undoneBy = (a: ActivityRow) => {
      const undo = a.undoneBy === undefined ? undefined : byId.get(a.undoneBy);
      if (!undo) return a.undoneBy ? { undoneBy: a.undoneBy } : {};
      return {
        undoneBy: undo.id,
        undoneAt: iso(undo.at),
        undoneByClient: {
          clientId: undo.clientId,
          ...(undo.clientName !== undefined ? { clientName: undo.clientName } : {}),
          ...(undo.clientKind !== undefined ? { clientKind: undo.clientKind } : {}),
        },
      };
    };
    const boards = ctx.lib.service.mayUseBoards(ctx.client);
    const { sight } = ctx.lib;
    const shown = rows
      .slice(0, limit)
      .map((a) => (boards ? a : namingNoBoard(a)))
      .map((a) => {
        const told = sight.seer === "agent" ? sight.told(a) : "all";
        return typeof told === "number" ? counting(a, told) : a;
      });
    return {
      activities: shown.map((a) => ({
        id: a.id,
        batchId: a.batchId,
        clientId: a.clientId,
        clientName: prefixUnits(a.clientName, 120),
        clientKind: a.clientKind,
        command: a.command,
        ...(a.summary ? { summary: a.summary } : {}),
        ...(a.touched ? { touched: a.touched } : {}),
        ...(a.read ? { read: { ...a.read } } : {}),
        at: iso(a.at),
        ...(a.undoes ? { undoes: a.undoes } : {}),
        ...(a.undoesCommand ? { undoesCommand: a.undoesCommand } : {}),
        ...(a.undoesSummary ? { undoesSummary: a.undoesSummary } : {}),
        ...undoneBy(a),
        ...(a.deleted !== undefined ? { deleted: a.deleted } : {}),
        ...(a.deletedBoards !== undefined ? { deletedBoards: a.deletedBoards } : {}),
        ...(a.cannotUndo ? { cannotUndo: a.cannotUndo } : {}),
      })),
      hasMore: rows.length > limit,
    };
  },

  ...detailHandlers,
  ...searchHandlers,
  ...descriptionHandlers,
  ...boardHandlers,
  "history.undo": historyUndo,
  "sync.changes": syncChanges,
  "sync.upsert": syncUpsert,

  // The app-level service.
  "clients.list": (ctx) => ctx.lib.service.handlers["clients.list"](),
  "clients.create": (ctx, p) => ctx.lib.service.handlers["clients.create"](ctx, p),
  "clients.update": (ctx, p) => ctx.lib.service.handlers["clients.update"](ctx, p),
  "clients.revoke": (ctx, p) => ctx.lib.service.handlers["clients.revoke"](ctx, p),
  "clients.answerPairing": (ctx, p) => ctx.lib.service.handlers["clients.answerPairing"](ctx, p),
  "clients.setAccess": (ctx, p) => ctx.lib.service.handlers["clients.setAccess"](ctx, p),
  "clients.setPaused": (ctx, p) => ctx.lib.service.handlers["clients.setPaused"](ctx, p),
  "clients.remove": (ctx, p) => ctx.lib.service.handlers["clients.remove"](ctx, p),
  "clients.resetRegistry": (ctx) => ctx.lib.service.handlers["clients.resetRegistry"](),
  "clients.setupText": (ctx, p) => ctx.lib.service.handlers["clients.setupText"](ctx, p),
  "inbox.failed": (ctx) => ctx.lib.service.handlers["inbox.failed"](),
  "inbox.retry": (ctx, p) => ctx.lib.service.handlers["inbox.retry"](ctx, p),
  "inbox.discard": (ctx, p) => ctx.lib.service.handlers["inbox.discard"](ctx, p),
  "inbox.folders": (ctx) => ctx.lib.service.folders.handlers["inbox.folders"](),
  "inbox.addFolder": (ctx, p) => ctx.lib.service.folders.handlers["inbox.addFolder"](ctx, p),
  "inbox.updateFolder": (ctx, p) => ctx.lib.service.folders.handlers["inbox.updateFolder"](ctx, p),
  "inbox.removeFolder": (ctx, p) => ctx.lib.service.folders.handlers["inbox.removeFolder"](ctx, p),
  "inbox.restoreFolder": (ctx, p) =>
    ctx.lib.service.folders.handlers["inbox.restoreFolder"](ctx, p),
  "app.info": (ctx) => ctx.lib.service.handlers["app.info"](),
  "library.storage": (ctx) => ctx.lib.service.handlers["library.storage"](),
  "extension.browsers": (ctx) => ctx.lib.service.handlers["extension.browsers"](),
  "extension.setBrowser": (ctx, p) => ctx.lib.service.handlers["extension.setBrowser"](ctx, p),
  "place.get": (ctx) => ctx.lib.service.place.handlers["place.get"](),
  "place.about": (ctx, p) => ctx.lib.service.place.handlers["place.about"](p),
  "place.open": (ctx, p) => ctx.lib.service.place.handlers["place.open"](p),
  "place.openNew": (ctx) => ctx.lib.service.place.handlers["place.openNew"](),
  "place.forgetEarlier": (ctx, p) => ctx.lib.service.place.handlers["place.forgetEarlier"](p),
  "place.openEarlier": (ctx, p) => ctx.lib.service.place.handlers["place.openEarlier"](p),
};
