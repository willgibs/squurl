// What the panel offers right after a save: where it went, to be changed, and one line on why it was
// saved. The app is asked with `items.amendSave`; nothing here reads or changes a page.
import type { ItemsAmendSaveParams } from "@squurl/api/types";
import { KEEP, plain } from "./plain.ts";
import { ITEM_ID_PATTERN, type State } from "./state.ts";

export const COLLECTION_ID_PATTERN = /^col_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
/** The longest note the app takes, in code units. */
export const NOTE_MAX = 20_000;

export interface Place {
  id: string;
  /** Shown as text only. */
  name: string;
}

/** Why the app did not do it, each with words of its own in the panel. */
export type AmendProblem = "old" | "closed" | "changed" | "late" | "gone" | "failed";

export interface After {
  /** What the save made, or put into a collection. */
  items: string[];
  /** The collection the save put them in; the Inbox while absent. */
  place?: Place;
  /**
   * It was in Squurl already: the collections that it is in beside `place`; null when an older app
   * did not say.
   */
  there?: string[] | null;
  /** It is put away in Squurl, and stays so: nothing is said of it from here. */
  away?: "trash" | "hidden";
  /** Its note as Squurl has it; absent for several items, which get none here. */
  note?: string;
  /** What became of the last thing asked for. */
  said?: { of: "note" | "place"; problem?: AmendProblem };
}

/** The collections of the library, for the panel alone. */
export interface Places {
  /** Where new saves go; the Inbox while absent. */
  to?: string;
  /** Parents before their children. */
  list: Place[];
  /** The name of the one new saves go to, where it is hidden: said, and offered nowhere. */
  unlisted?: Place;
}

type Saved = Extract<State, { kind: "saved" }>;

/** What can still be said of a save; nothing of one that waits, or that the app gave no item for. */
export function afterSave(state: State): After | undefined {
  if (state.kind !== "saved" || state.queued || state.item === undefined) return undefined;
  const { place, there } = state;
  return {
    items: [state.item],
    ...(place && { place }),
    ...(there && { there: state.in?.filter((id) => id !== place?.id) ?? null }),
    ...(state.putAway ? { away: state.putAway } : { note: state.note ?? "" }),
  };
}

/** The same of several pictures: those that are new, or that the save put into a collection. */
export function afterPictures(states: (State | undefined)[]): After | undefined {
  const saved = states.filter(
    (one): one is Saved => one?.kind === "saved" && one.item !== undefined && !one.queued,
  );
  const ours = saved.filter((one) => one.there !== true || one.place !== undefined);
  const place = ours.find((one) => one.place !== undefined)?.place;
  if (ours.length === 0) return undefined;
  return { items: ours.map((one) => one.item as string), ...(place && { place }) };
}

type Obj = Record<string, unknown>;
const isObj = (raw: unknown): raw is Obj =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw);
const isCollection = (raw: unknown): raw is string =>
  typeof raw === "string" && COLLECTION_ID_PATTERN.test(raw);

export function readPlace(raw: unknown): Place | undefined {
  if (!isObj(raw) || !isCollection(raw["id"]) || typeof raw["name"] !== "string") return undefined;
  return { id: raw["id"], name: plain(raw["name"]) };
}

const idsOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter(isCollection) : []);

/** What an `items.add` outcome, with its result, says beyond its id. */
export function placedBy(outcome: Obj, result: Obj): Partial<Saved> {
  const there = outcome["status"] === "duplicate";
  const place = !there || outcome["filed"] === true ? readPlace(result["collection"]) : undefined;
  const note = outcome["note"];
  const putAway =
    outcome["trashed"] === true ? "trash" : outcome["hidden"] === true ? "hidden" : undefined;
  return {
    ...(there && putAway && { putAway }),
    ...(place && { place }),
    ...(there &&
      Array.isArray(outcome["collectionIds"]) && { in: idsOf(outcome["collectionIds"]) }),
    ...(typeof note === "string" && note !== "" && { note }),
  };
}

const PROBLEMS = new Set<string>(["old", "closed", "changed", "late", "gone", "failed"]);

/** Reads what storage gave back; anything malformed counts as nothing. */
export function readAfter(raw: unknown): After | undefined {
  if (!isObj(raw) || !Array.isArray(raw["items"])) return undefined;
  const items = raw["items"].filter(
    (id): id is string => typeof id === "string" && ITEM_ID_PATTERN.test(id),
  );
  if (items.length === 0) return undefined;
  const place = readPlace(raw["place"]);
  const { note, said } = raw;
  const problem = isObj(said) ? said["problem"] : undefined;
  return {
    items,
    ...(place && { place }),
    ...(raw["there"] !== undefined && {
      there: raw["there"] === null ? null : idsOf(raw["there"]),
    }),
    ...((raw["away"] === "trash" || raw["away"] === "hidden") && { away: raw["away"] }),
    ...(typeof note === "string" && note.length <= NOTE_MAX && { note }),
    ...(isObj(said) &&
      (said["of"] === "note" || said["of"] === "place") && {
        said: {
          of: said["of"],
          ...(PROBLEMS.has(String(problem)) && { problem: problem as AmendProblem }),
        },
      }),
  };
}

export function readPlaces(raw: unknown): Places | undefined {
  if (!isObj(raw) || !Array.isArray(raw["list"])) return undefined;
  const list = raw["list"].flatMap((one) => readPlace(one) ?? []);
  const unlisted = readPlace(raw["unlisted"]);
  return {
    list,
    ...(isCollection(raw["to"]) && { to: raw["to"] }),
    ...(unlisted && { unlisted }),
  };
}

/** The answer to `collections.list`, each collection with the names of those it lies in. */
export function placesFrom(reply: unknown): Places | undefined {
  const result = isObj(reply) && reply["status"] === "ok" ? reply["result"] : undefined;
  if (!isObj(result) || !Array.isArray(result["collections"])) return undefined;
  const paths = new Map<string, string>();
  const list = result["collections"].flatMap((raw) => {
    const place = readPlace(raw);
    if (place === undefined) return [];
    const parent = paths.get(String((raw as Obj)["parentId"]));
    if (parent !== undefined) place.name = `${parent} / ${place.name}`.slice(0, KEEP);
    paths.set(place.id, place.name);
    return [place];
  });
  const to = result["savesTo"];
  // Of the hidden ones the app says the one that `savesTo` names (since API 1.1.0).
  const hidden = Array.isArray(result["hidden"]) ? result["hidden"] : [];
  const unlisted = hidden.flatMap((raw) => readPlace(raw) ?? []).find((one) => one.id === to);
  return { list, ...(isCollection(to) && { to }), ...(unlisted && { unlisted }) };
}

/** A note as it is kept: without the empty lines around it. */
export const noteOf = (text: string): string => text.trim().slice(0, NOTE_MAX);

/** What is asked of the app for a line on why; nothing where the note says that already. */
export function noteParams({ items, note = "" }: After, text: string): Asked | undefined {
  const next = noteOf(text);
  if (next === noteOf(note)) return undefined;
  return { ids: items, note: next === "" ? null : next, noteWas: note === "" ? null : note };
}

/** What is asked of the app for another place; null is where it was, or the Inbox. */
export function placeParams({ items, place }: After, to: string | null): Asked | undefined {
  return to === (place?.id ?? null) ? undefined : { ids: items, collectionId: to };
}

export type Asked = Omit<ItemsAmendSaveParams, "ids" | "collectionId"> & {
  ids: string[];
  collectionId?: string | null;
};

/** The answer to `items.amendSave`: the collection of a new place, or what went wrong. */
export function amended(reply: unknown): { place?: Place } | { problem: AmendProblem } {
  if (!isObj(reply)) return { problem: "failed" };
  if (reply["status"] === "ok" && isObj(reply["result"])) {
    const place = readPlace(reply["result"]["collection"]);
    return place ? { place } : {};
  }
  const error = isObj(reply["error"]) ? reply["error"] : {};
  switch (error["code"]) {
    case "UNKNOWN_COMMAND":
      return { problem: "old" };
    case "APP_NOT_RUNNING":
      return { problem: "closed" };
    case "CONFLICT":
      return { problem: "changed" };
    case "SCOPE_DENIED":
      return { problem: "late" };
    case "NOT_FOUND":
      return { problem: "gone" };
    default:
      return { problem: "failed" };
  }
}

/** What the panel has after an answer. */
export function withAnswer(after: After, asked: Asked, answer: ReturnType<typeof amended>): After {
  const of = asked.collectionId === undefined ? "note" : "place";
  if ("problem" in answer) return { ...after, said: { of, problem: answer.problem } };
  const { place, ...rest } = after;
  if (of === "note") return { ...after, note: asked.note ?? "", said: { of } };
  return { ...rest, ...(answer.place && { place: answer.place }), said: { of } };
}
