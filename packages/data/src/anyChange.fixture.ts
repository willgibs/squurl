// Changes that bring a save into a list, take it out or leave it where it is, as the dice fall, and
// the lists they are held against: for the tests of `plainList.ts` on the mock core
// (plainList.test.ts) and on the real one (apps/mac-ui/real/lists.walk.ts).
import type { CollectionID, ItemID, TagID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";
import { type ItemQuery, rowsOf, type ViewQuery } from "./query.ts";

/** The same numbers for the same seed. */
export function dice(seed: number): (sides: number) => number {
  let s = seed;
  return (sides) => {
    s = (Math.imul(s, 1_103_515_245) + 12_345) >>> 0;
    return (s >>> 8) % sides;
  };
}

/** `SQUURL_SEED`, for a series that went wrong, or another one each time. */
export const freshSeed = (): number =>
  Number(process.env.SQUURL_SEED) || (Date.now() % 1_000_000) + 1;

export interface Filed {
  collection: CollectionID;
  tag: TagID;
}

/** A list for every condition that a record answers, from both ends. */
export const plainLists = ({ collection, tag }: Filed): ViewQuery[] =>
  (["newest", "oldest"] as const).flatMap((sort) => [
    { filter: {}, sort },
    { filter: { scope: "unsorted" }, sort },
    { filter: { scope: "hidden" }, sort },
    { filter: { scope: "trash" }, sort },
    { filter: { scope: "all", kinds: ["note"] }, sort },
    { filter: { collectionIds: [collection] }, sort },
    { filter: { tagIds: [tag] }, sort },
    { filter: { untagged: true }, sort },
  ]);

/** Every kind of change that `anyChange` makes. */
export const KINDS = [
  "title",
  "trash",
  "restore",
  "hide",
  "unhide",
  "tag",
  "untag",
  "file",
  "unfile",
  "add",
  "undo",
] as const;
export type Kind = (typeof KINDS)[number];

/** So many of the latest changes one is picked from to be undone. */
export const UNDOES_AMONG = 5;

/**
 * One change to some of `ids`, to which what it adds comes. What cannot be done now (an undo of what
 * changed since) is refused, and changes nothing: then it is null, and a test that goes by these has
 * to see each kind done.
 */
export async function anyChange(
  { call }: CoreClient,
  roll: (sides: number) => number,
  step: number,
  ids: ItemID[],
  { collection, tag }: Filed,
): Promise<Kind | null> {
  const count = roll(12) === 0 ? 60 : 1 + roll(3);
  const some = Array.from({ length: count }, () => ids[roll(ids.length)] as ItemID);
  const itemIds = [...new Set(some)];
  const doing: Record<Kind, () => Promise<unknown>> = {
    title: () => call("items.update", { id: itemIds[0] as ItemID, title: `Wall ${step}` }),
    trash: () => call("items.trash", { ids: itemIds }),
    restore: () => call("items.restore", { ids: itemIds }),
    hide: () => call("items.hide", { ids: itemIds }),
    unhide: () => call("items.unhide", { ids: itemIds }),
    tag: () => call("tags.add", { name: `tag ${roll(3)}`, itemIds }),
    untag: () => call("tags.remove", { id: tag, itemIds }),
    file: () => call("collections.addItems", { id: collection, itemIds }),
    unfile: () => call("collections.removeItems", { id: collection, itemIds }),
    add: async () => {
      const inputs = Array.from({ length: count }, (_, i) => ({
        kind: "note" as const,
        text: `Note ${step}.${i}`,
      }));
      for (const part of chunk(inputs, LIMITS.addInputs))
        for (const made of (await call("items.add", { inputs: part })).outcomes)
          if ("id" in made && made.id) ids.push(made.id);
    },
    undo: async () => {
      const { activities } = await call("history.list", { limit: UNDOES_AMONG });
      const last = activities[roll(activities.length)];
      if (last) await call("history.undo", { target: { kind: "activity", id: last.id } });
    },
  };
  const kind = KINDS[roll(KINDS.length)] as Kind;
  return doing[kind]().then(
    () => kind,
    () => null,
  );
}

/** Waits, for as many `looks`, until each list is what a fresh read gives, and tells those that are not. */
export async function settled(
  core: CoreClient,
  lists: readonly ItemQuery[],
  looks: number,
  wait: () => Promise<unknown>,
): Promise<{ query: ViewQuery; held: unknown; asked: unknown }[]> {
  for (let look = 1; ; look++) {
    const all = await Promise.all(
      lists.map(async (list) => {
        const rows = rowsOf(await core.call("items.query", list.query));
        const held = { rows: list.rows(), total: list.total };
        return { query: list.query, held, asked: { rows, total: rows.length } };
      }),
    );
    const apart = all.filter(({ held, asked }) => JSON.stringify(held) !== JSON.stringify(asked));
    if (apart.length === 0 || look >= looks) return apart;
    await wait();
  }
}
