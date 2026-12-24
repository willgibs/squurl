// Details in the mock core (packages/api/README.md, "Details"): the parts of an item's picture
// somebody pointed at. The Swift core does the same (native/Sources/SquurlStore/LibraryStore+Details.swift).
import type { CommandName, ParamsOf, ResultOf } from "@squurl/api/commands";
import { DETAILS_MAX, DETAILS_WORDS_MAX } from "@squurl/api/limits";
import { firstMatch, snippet, textMatches } from "@squurl/api/text-search";
import type {
  ClientStamp,
  DetailID,
  DetailPlace,
  ItemDetail,
  ItemID,
  ItemMatch,
} from "@squurl/api/types";
import { isPdf, isRead } from "./analysis.ts";
import type { Context, MockLibrary } from "./library.ts";
import { sentence } from "./sentences.ts";
import { type ItemRow, MockError, type RowOp } from "./store.ts";

export interface DetailRow {
  id: DetailID;
  itemId: ItemID;
  place: DetailPlace;
  words?: string;
  madeBy: ClientStamp;
  createdAt: number;
  updatedAt: number;
  rev: number;
}

type DetailCommand = Extract<CommandName, `details.${string}`>;

const keyOf = (row: Pick<DetailRow, "id" | "itemId">) => `${row.itemId}/${row.id}`;

/** An item's details, in the order they were made. */
export function detailsOf(lib: MockLibrary, id: ItemID): DetailRow[] {
  return lib.tables.item_detail
    .forItem(id)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

export function detailView({ itemId: _, ...row }: DetailRow): ItemDetail {
  return {
    ...row,
    place: { ...row.place },
    madeBy: { ...row.madeBy },
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

/** What `items.matches` says of the details: the first with every word, else the first with any. */
export function detailMatch(query: string[], rows: readonly DetailRow[]): ItemMatch["detail"] {
  const row =
    rows.find((d) => textMatches(query, [d.words])) ?? rows.find((d) => firstMatch(query, d.words));
  const at = firstMatch(query, row?.words);
  return row?.words && at ? { id: row.id, snippet: snippet(row.words, at) } : undefined;
}

// Places -----------------------------------------------------------------------

/** Places are kept to six decimals, so they are reckoned in millionths. */
const WHOLE = 1_000_000;
const nearest = (v: number) => Math.floor(v + 0.5);
const millionths = (v: number) => nearest(v * WHOLE);

const invalid = (command: string, issues: { path: string; message: string }[]) =>
  new MockError("INVALID", `${command}: invalid request`, undefined, issues);

/** The place as it is kept, whatever it is of. An edge that only rounding pushed out is brought in. */
function framed(command: string, place: DetailPlace): DetailPlace {
  const issues: { path: string; message: string }[] = [];
  const side = (from: "x" | "y", long: "width" | "height") => {
    const start = millionths(place[from]);
    const length = millionths(place[long]);
    const over = start + length - WHOLE;
    if (over > 1 || length - Math.max(0, over) < 1) {
      issues.push({
        path: `$.params.place.${long}`,
        message: `${from} and ${long} together are more than 1`,
      });
    }
    return [start / WHOLE, (length - Math.max(0, over)) / WHOLE] as const;
  };
  const [x, width] = side("x", "width");
  const [y, height] = side("y", "height");
  if (issues.length > 0) throw invalid(command, issues);
  return { ...place, x, y, width, height };
}

/** `place` on this item: its page and its moment, where it has them. */
function placedOn(
  lib: MockLibrary,
  command: string,
  item: ItemRow,
  place: DetailPlace,
): DetailPlace {
  if (!isRead(item)) {
    throw new MockError("CONFLICT", `item ${item.id} has no picture to point at`, {
      reason: "no_picture",
    });
  }
  const { page, at, ...frame } = place;
  const issues: { path: string; message: string }[] = [];
  const pdf = isPdf(item);
  const pages = pdf ? lib.pages.of(item)?.sizes.length : undefined;
  if (page !== undefined && !pdf) {
    issues.push({ path: "$.params.place.page", message: "only a PDF has pages" });
  } else if (page !== undefined && pages && page > pages) {
    issues.push({ path: "$.params.place.page", message: `the PDF has ${pages} pages` });
  }
  const moment = at === undefined ? undefined : nearest(at * 1000);
  if (moment !== undefined && item.kind !== "video") {
    issues.push({ path: "$.params.place.at", message: "only a video has moments" });
  } else if (
    moment !== undefined &&
    item.duration !== undefined &&
    moment > Math.ceil(item.duration * 1000)
  ) {
    issues.push({ path: "$.params.place.at", message: `the video ends at ${item.duration}` });
  }
  if (issues.length > 0) throw invalid(command, issues);
  return {
    ...frame,
    ...(pdf ? { page: page ?? 1 } : {}),
    ...(moment !== undefined ? { at: moment / 1000 } : {}),
  };
}

// Room -------------------------------------------------------------------------

/** How much the words take, in code points. */
const lengthOf = (row: DetailRow | undefined) => Array.from(row?.words ?? "").length;

/** Refuses what leaves an item with more details, or more words in them, than it holds. */
export function checkDetails(lib: MockLibrary, ops: readonly RowOp[]): void {
  const grown = new Map<ItemID, { details: number; words: number }>();
  for (const op of ops) {
    if (op.entity !== "item_detail") continue;
    const [before, after] = [op.before, op.after] as (DetailRow | undefined)[];
    const id = (after ?? before)?.itemId;
    if (!id) continue;
    const by = grown.get(id) ?? { details: 0, words: 0 };
    by.details += (after ? 1 : 0) - (before ? 1 : 0);
    by.words += lengthOf(after) - lengthOf(before);
    grown.set(id, by);
  }
  for (const [id, by] of grown) {
    const rows = lib.tables.item_detail.forItem(id);
    if (by.details > 0 && rows.length > DETAILS_MAX) {
      throw new MockError("CONFLICT", `an item holds at most ${DETAILS_MAX} details`, {
        reason: "details_full",
        of: "details",
        limit: DETAILS_MAX,
      });
    }
    const words = rows.reduce((sum, d) => sum + lengthOf(d), 0);
    if (by.words > 0 && words > DETAILS_WORDS_MAX) {
      throw new MockError(
        "CONFLICT",
        `the words of an item's details hold at most ${DETAILS_WORDS_MAX} characters together`,
        { reason: "details_full", of: "words", limit: DETAILS_WORDS_MAX },
      );
    }
  }
}

// Commands ---------------------------------------------------------------------

const wordsOf = (words: string | null | undefined): { words?: string } => {
  const said = words?.trim();
  return said ? { words: said } : {};
};

function detail(lib: MockLibrary, id: DetailID): DetailRow {
  for (const row of lib.tables.item_detail.values()) if (row.id === id) return row;
  throw new MockError("NOT_FOUND", `detail ${id} does not exist`, { id });
}

const now = (lib: MockLibrary, row: DetailRow) =>
  detailView(lib.tables.item_detail.get(keyOf(row)) as DetailRow);

export const detailHandlers: {
  [K in DetailCommand]: (ctx: Context, params: ParamsOf<K>) => ResultOf<K>;
} = {
  "details.add": (ctx, p) => {
    const { lib, client } = ctx;
    const place = framed(ctx.command, p.place);
    const item = lib.tables.item.get(p.itemId);
    if (!item) {
      throw new MockError("NOT_FOUND", `item ${p.itemId} does not exist`, { id: p.itemId });
    }
    const { value: row, activityId } = ctx.write(sentence.detail("add"), (tx) => {
      const made: DetailRow = {
        id: lib.makeId<DetailID>("det"),
        itemId: item.id,
        place: placedOn(lib, ctx.command, item, place),
        ...wordsOf(p.words),
        madeBy: { clientId: client.id, clientName: client.name, clientKind: client.kind },
        createdAt: tx.now,
        updatedAt: tx.now,
        rev: 0,
      };
      tx.put("item_detail", keyOf(made), made);
      checkDetails(lib, tx.ops);
      return made;
    });
    if (!activityId) throw new Error("a detail that was made is recorded");
    return { itemId: item.id, detail: now(lib, row), activityId };
  },

  "details.update": (ctx, p) => {
    const lib = ctx.lib;
    const framedPlace = p.place && framed(ctx.command, p.place);
    const row = detail(lib, p.id);
    if (p.expectedRev !== undefined && p.expectedRev !== row.rev) {
      throw new MockError(
        "CONFLICT",
        `the record is at revision ${row.rev}, not ${p.expectedRev}`,
        {
          reason: "stale_rev",
          rev: row.rev,
        },
      );
    }
    const item = lib.tables.item.get(row.itemId) as ItemRow;
    const { activityId } = ctx.write(sentence.detail("update"), (tx) => {
      const { words: _, ...rest } = row;
      const next: DetailRow = {
        ...rest,
        ...(framedPlace ? { place: placedOn(lib, ctx.command, item, framedPlace) } : {}),
        ...wordsOf(p.words === undefined ? row.words : p.words),
      };
      const same =
        next.words === row.words && JSON.stringify(sorted(next)) === JSON.stringify(sorted(row));
      if (!same) tx.put("item_detail", keyOf(row), { ...next, updatedAt: tx.now });
      checkDetails(lib, tx.ops);
    });
    return { itemId: row.itemId, detail: now(lib, row), activityId };
  },

  "details.remove": (ctx, p) => {
    const row = detail(ctx.lib, p.id);
    const { activityId } = ctx.write(sentence.detail("remove"), (tx) =>
      tx.delete("item_detail", keyOf(row)),
    );
    if (!activityId) throw new Error("a detail that was removed is recorded");
    return { itemId: row.itemId, activityId };
  },
};

/** A place's numbers in one order, to compare by. */
function sorted({ place }: DetailRow) {
  return [place.x, place.y, place.width, place.height, place.page ?? null, place.at ?? null];
}
