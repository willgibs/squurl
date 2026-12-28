// Kept searches in the mock core (packages/api/README.md, "Kept searches"): words and conditions
// under a name. The Swift core does the same (native/Sources/SquurlStore/LibraryStore+Searches.swift).
import type { CommandName, ParamsOf, ResultOf } from "@squurl/api/commands";
import { dayBounds, isDay, rangeDays } from "@squurl/api/search-days";
import type {
  ItemFilter,
  ItemSort,
  KeptSearch,
  SearchCondition,
  SearchID,
} from "@squurl/api/types";
import type { Context, MockLibrary } from "./library.ts";
import { sentence } from "./sentences.ts";
import { MockError, type RowOp, type SearchRow } from "./store.ts";

type SearchCommand = Extract<CommandName, `searches.${string}`>;
type Issue = { path: string; message: string };

/** The tags, and the collections, one filter holds. */
const IDS_MAX = 20;

const refused = (command: string, ...issues: Issue[]) =>
  new MockError("INVALID", `${command}: invalid request`, undefined, issues);

const trimmed = (s: string | null | undefined): string | undefined => s?.trim() || undefined;

/** What a condition's id names now, or undefined once it is deleted. */
function named(lib: MockLibrary, c: SearchCondition): { name?: string } | undefined {
  if (c.type === "tag") return lib.tables.tag.get(c.id);
  if (c.type === "collection") return lib.tables.collection.get(c.id);
  if (c.type !== "like") return {};
  const item = lib.tables.item.get(c.id);
  return item && (item.title ? { name: item.title } : {});
}

// Views ------------------------------------------------------------------------

/** A condition as it is answered: with the name its id has now, or the last one, and `gone`. */
function conditionView(lib: MockLibrary, c: SearchCondition): SearchCondition {
  if (c.type !== "tag" && c.type !== "collection" && c.type !== "like") return { ...c };
  const now = named(lib, c);
  const name = now ? now.name : c.name;
  const { type, id } = c;
  return { type, id, ...(name ? { name } : {}), ...(now ? {} : { gone: true }) } as SearchCondition;
}

/** What the search asks for at this moment, as `items.query` takes it. */
export function filterOf(
  search: Pick<SearchRow, "words" | "conditions">,
  now: Date,
  timeZone?: string,
): ItemFilter {
  const filter: ItemFilter = {};
  const tagIds = search.conditions.flatMap((c) => (c.type === "tag" ? [c.id] : []));
  const collectionIds = search.conditions.flatMap((c) => (c.type === "collection" ? [c.id] : []));
  if (collectionIds.length > 0) filter.collectionIds = collectionIds;
  if (tagIds.length > 0) filter.tagIds = tagIds;
  if (search.words) filter.text = search.words;
  const clock = { now, ...(timeZone ? { timeZone } : {}) };
  for (const c of search.conditions) {
    if (c.type === "kinds") filter.kinds = [...c.kinds];
    if (c.type === "untagged") filter.untagged = true;
    if (c.type === "color") filter.color = c.color;
    if (c.type === "added") {
      Object.assign(filter, dayBounds(rangeDays(c.range, clock), timeZone));
    }
    if (c.type === "dates") Object.assign(filter, dayBounds(c, timeZone));
  }
  return filter;
}

/** Nothing was added before this, so a filter that asks for it finds nothing. */
const BEFORE_ANYTHING = new Date(0).toISOString();

function searchView(lib: MockLibrary, row: SearchRow): KeptSearch {
  const { createdAt, updatedAt, conditions, sort, ...rest } = row;
  const like = conditions.find((c) => c.type === "like");
  const filter = filterOf(row, new Date(lib.now()));
  // The filter names no picture, so on its own it would find all that the picture was to narrow.
  if (like && !named(lib, like)) filter.addedBefore = BEFORE_ANYTHING;
  return {
    ...rest,
    conditions: conditions.map((c) => conditionView(lib, c)),
    // An undo can leave the order of a color without its color.
    ...(sort && !sortIssue(sort, row) ? { sort } : {}),
    createdAt: new Date(createdAt).toISOString(),
    updatedAt: new Date(updatedAt).toISOString(),
    filter,
    ...(like?.type === "like" ? { likeId: like.id } : {}),
  };
}

// What is kept -----------------------------------------------------------------

/** Which of the conditions stand once in a search: a range and chosen dates are both its date. */
const ONCE: Partial<Record<SearchCondition["type"], string>> = {
  kinds: "kinds",
  added: "date",
  dates: "date",
  color: "color",
  like: "picture to be like",
  untagged: "untagged",
};

/**
 * The conditions as they are kept: a tag or a collection named twice is there once, each with the
 * name it has now. `had` are the ones the search had: what they name may be deleted since.
 */
function keep(
  lib: MockLibrary,
  command: string,
  conditions: readonly SearchCondition[],
  had: readonly SearchCondition[] = [],
): SearchCondition[] {
  const out: SearchCondition[] = [];
  const issues: Issue[] = [];
  const seen = new Set<string>();
  conditions.forEach((c, i) => {
    const path = `$.params.conditions[${i}]`;
    const once = ONCE[c.type];
    if (once) {
      if (seen.has(once)) issues.push({ path, message: `a search has one ${once} condition` });
      seen.add(once);
    }
    switch (c.type) {
      case "tag":
      case "collection": {
        if (out.some((o) => o.type === c.type && o.id === c.id)) return;
        if (out.filter((o) => o.type === c.type).length === IDS_MAX) {
          issues.push({ path, message: `at most ${IDS_MAX} of these` });
        }
        out.push({ type: c.type, id: c.id } as SearchCondition);
        return;
      }
      case "like":
        out.push({ type: "like", id: c.id });
        return;
      case "kinds":
        out.push({ type: "kinds", kinds: [...new Set(c.kinds)] });
        return;
      case "dates": {
        if (c.from === undefined && c.to === undefined) {
          issues.push({ path, message: "dates need a first or a last day" });
        }
        for (const end of ["from", "to"] as const) {
          const day = c[end];
          if (day !== undefined && !isDay(day)) {
            issues.push({ path: `${path}.${end}`, message: "is no day in the calendar" });
          }
        }
        out.push({ ...c });
        return;
      }
      default:
        out.push({ ...c });
    }
  });
  if (issues.length > 0) throw refused(command, ...issues);
  return out.map((c) => {
    if (c.type !== "tag" && c.type !== "collection" && c.type !== "like") return c;
    const now = named(lib, c);
    const before = had.find((h) => h.type === c.type && "id" in h && h.id === c.id);
    if (!now) {
      if (before) return before;
      const what = c.type === "like" ? "item" : c.type;
      throw new MockError("NOT_FOUND", `${what} ${c.id} does not exist`, { id: c.id });
    }
    // An item's title is never written down with the search: it goes when the item does.
    return c.type === "like" ? c : { ...c, name: now.name as string };
  });
}

/** Whether an order can be asked for with what the search asks for (as `items.query` has it). */
function sortIssue(sort: ItemSort, search: Pick<SearchRow, "words" | "conditions">) {
  const has = (type: SearchCondition["type"]) => search.conditions.some((c) => c.type === type);
  if (has("like")) return "a search for pictures like one has them nearest first";
  if (sort === "nearest_color" && !has("color")) return "nearest_color needs a color";
  if (sort === "best_match" && !search.words) return "best_match needs words";
  return undefined;
}

/** Conditions by what somebody would tell them apart: the last known names are no part of it. */
const bare = (conditions: readonly SearchCondition[]) =>
  JSON.stringify(
    conditions.map((c) => {
      const {
        name: _,
        gone: __,
        ...rest
      } = c as SearchCondition & {
        name?: string;
        gone?: boolean;
      };
      return Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1));
    }),
  );

const asked = (row: SearchRow) =>
  JSON.stringify([row.name, row.words ?? null, row.sort ?? null, bare(row.conditions)]);

const inOrder = (lib: MockLibrary): SearchRow[] =>
  [...lib.tables.search.values()].sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));

function mustBeAPerson({ client }: Context): void {
  if (client.kind === "app" || client.kind === "cli") return;
  throw new MockError("SCOPE_DENIED", "only the app and the command line change kept searches", {
    reason: "person_only",
  });
}

function search(lib: MockLibrary, id: SearchID): SearchRow {
  const row = lib.tables.search.get(id);
  if (!row) throw new MockError("NOT_FOUND", `search ${id} does not exist`, { id });
  return row;
}

/**
 * Refuses an undo that takes away the last thing a search asks for, when what it asked for besides
 * was taken away since: a search that asks for nothing would find everything.
 */
export function checkSearches(lib: MockLibrary, ops: readonly RowOp[]): void {
  for (const op of ops) {
    const row = op.entity === "search" ? lib.tables.search.get(op.key) : undefined;
    if (!row || row.words || row.conditions.length > 0) continue;
    throw new MockError("CONFLICT", `search ${row.id} would ask for nothing`, {
      reason: "changed_since",
    });
  }
}

// Commands ---------------------------------------------------------------------

export const searchHandlers: {
  [K in SearchCommand]: (ctx: Context, params: ParamsOf<K>) => ResultOf<K>;
} = {
  "searches.list": ({ lib }) => ({
    searches: inOrder(lib)
      .filter((row) => !lib.sight.hidesSearch(row.id))
      .map((row, at) => ({
        ...searchView(lib, row),
        // A gap would tell an agent of one it does not know.
        ...(lib.sight.seer === "agent" ? { position: at + 1 } : {}),
      })),
  }),

  "searches.create": (ctx, p) => {
    mustBeAPerson(ctx);
    const { lib, command } = ctx;
    const name = trimmed(p.name);
    if (!name) throw refused(command, { path: "$.params.name", message: "the name is empty" });
    const words = trimmed(p.words);
    const conditions = keep(lib, command, p.conditions);
    if (!words && conditions.length === 0) {
      const message = "a search asks for words or a condition";
      throw refused(command, { path: "$.params.conditions", message });
    }
    const wrong = p.sort && sortIssue(p.sort, { ...(words ? { words } : {}), conditions });
    if (wrong) throw refused(command, { path: "$.params.sort", message: wrong });
    const id = lib.makeId<SearchID>("sch");
    const { activityId } = ctx.write(sentence.search("create", name), (tx) => {
      const last = inOrder(lib).at(-1)?.position ?? 0;
      tx.put("search", id, {
        id,
        name,
        ...(words ? { words } : {}),
        conditions,
        ...(p.sort ? { sort: p.sort } : {}),
        position: Math.max(0, last) + 1,
        createdAt: tx.now,
        updatedAt: tx.now,
        rev: 0,
      });
    });
    return { search: searchView(lib, search(lib, id)), activityId };
  },

  "searches.update": (ctx, p) => {
    mustBeAPerson(ctx);
    const { lib, command } = ctx;
    const row = search(lib, p.id);
    if (p.expectedRev !== undefined && p.expectedRev !== row.rev) {
      const message = `the record is at revision ${row.rev}, not ${p.expectedRev}`;
      throw new MockError("CONFLICT", message, { reason: "stale_rev", rev: row.rev });
    }
    const name = p.name === undefined ? row.name : trimmed(p.name);
    if (!name) throw refused(command, { path: "$.params.name", message: "the name is empty" });
    const words = p.words === undefined ? row.words : trimmed(p.words);
    const sent = p.conditions && keep(lib, command, p.conditions, row.conditions);
    // The same ones again leave what is kept as it is, with the names it was kept with.
    const conditions = sent && bare(sent) !== bare(row.conditions) ? sent : row.conditions;
    if (!words && conditions.length === 0) {
      const path = p.conditions ? "$.params.conditions" : "$.params.words";
      throw refused(command, { path, message: "a search asks for words or a condition" });
    }
    const asks = { ...(words ? { words } : {}), conditions };
    const wrong = p.sort && sortIssue(p.sort, asks);
    if (wrong) throw refused(command, { path: "$.params.sort", message: wrong });
    // The order it had goes with the color or the words it was the order of.
    const had = row.sort && !sortIssue(row.sort, asks) ? row.sort : undefined;
    const sort = p.sort === undefined ? had : (p.sort ?? undefined);
    const { words: _, sort: __, ...rest } = row;
    const next: SearchRow = { ...rest, ...asks, name, ...(sort ? { sort } : {}) };
    const { activityId } = ctx.write(sentence.search("update", name), (tx) => {
      if (asked(next) !== asked(row)) tx.put("search", row.id, { ...next, updatedAt: tx.now });
    });
    return { search: searchView(lib, search(lib, p.id)), activityId };
  },

  "searches.reorder": (ctx, p) => {
    mustBeAPerson(ctx);
    const { lib } = ctx;
    const all = lib.tables.search;
    const inSight = [...all.keys()].filter((id) => !lib.sight.hidesSearch(id));
    const named = new Set<string>(p.ids.filter((id) => inSight.includes(id)));
    if (named.size !== p.ids.length || named.size !== inSight.length) {
      throw new MockError("CONFLICT", "ids are not exactly the kept searches", {
        reason: "siblings_changed",
      });
    }
    // One out of sight keeps its place among them.
    const next = p.ids.values();
    const ids = inOrder(lib).map((row) =>
      named.has(row.id) ? (next.next().value as SearchID) : row.id,
    );
    const { activityId } = ctx.write(sentence.reorderedSearches(), (tx) => {
      ids.forEach((id, i) => {
        const row = search(lib, id);
        if (row.position !== i + 1) {
          tx.put("search", id, { ...row, position: i + 1, updatedAt: tx.now });
        }
      });
    });
    return { activityId };
  },

  "searches.delete": (ctx, p) => {
    mustBeAPerson(ctx);
    const row = search(ctx.lib, p.id);
    const { activityId } = ctx.write(sentence.search("delete", row.name), (tx) =>
      tx.delete("search", row.id),
    );
    if (!activityId) throw new Error("a search that was deleted is recorded");
    return { activityId };
  },
};
