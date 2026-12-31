// What the home page says of the sample library, asked of the library itself: the demo's own core,
// run here while the page is built. Nothing on the page names a picture, a collection or a count by
// hand, so it is true of whatever set `just samples` has put in; brand/samples/picks.ts chooses
// what is looked for (`home`).

import { isNotThis, takeLead } from "@squurl/api/board-take";
import type {
  BatchID,
  BoardID,
  Collection,
  Item,
  ItemID,
  ItemSort,
  RGB24,
} from "@squurl/api/types";
import { askFamilies, familyStarts } from "@squurl/app/wall";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { type GivenLibrary, MockLibrary } from "@squurl/core-mock";
import samples from "@squurl/core-mock/sample-library";
import {
  type ActivitySession,
  ActivityStore,
  LibraryStore,
  pictureTextOnly,
  Sorting,
  type SortingSnapshot,
} from "@squurl/data";
import choices from "../../content/samples.json" with { type: "json" };

/** Fewer than this leave the sheet of answers half empty. */
const LEAST_FOUND = 5;
/** An agent, and when the page says each thing was done, newest first. */
const FILER = {
  name: "Claude Desktop",
  batch: "bat_01M2ZA4T0000000000000000F1" as BatchID,
  day: 13,
  times: ["21:42", "21:41", "21:40"],
};
/** When the list of what it did is looked at. */
export const NOW = Date.UTC(2026, 10, 13, 21, 45);

const at = (day: number, time: string) => `2026-11-${day}T${time}:00.000Z`;
const library = samples as GivenLibrary;
const byTitle = new Map(library.items.map((i) => [i.title, i.file as string]));
const DAY = 86_400_000;

export const hex = (color: RGB24): string => `#${color.toString(16).padStart(6, "0")}`;
/** The sample picture an item is. */
export const fileOf = (item: Pick<Item, "title">): string => {
  const file = byTitle.get(item.title ?? "");
  if (!file) throw new Error(`no sample picture has the title ${item.title}`);
  return file;
};

/** The sample library, opened afresh, as one client of it sees it. */
async function open() {
  const mock = new MockLibrary({ library, name: "Sample library" });
  const core = createCoreClient(inProcessTransport(mock.connect()));
  const store = new LibraryStore(core, { debounceMs: 0 });
  await store.start();
  return { core, store };
}

/** Sort with a picture on its stage, on the library as it is at that moment. */
export interface Sorted {
  core: CoreClient;
  store: LibraryStore;
  state: SortingSnapshot;
}

export interface Shelf {
  name: string;
  files: string[];
}

export type Facts = Awaited<ReturnType<typeof readFacts>>;

export async function readFacts(home: typeof choices = choices) {
  const { core, store } = await open();
  const problems: string[] = [];
  const look = (ok: unknown, what: string) => {
    if (!ok) problems.push(what);
  };

  /** The records of some items, in the order asked for. */
  const read = async (ids: readonly ItemID[]): Promise<Item[]> => {
    if (ids.length === 0) return [];
    const { items } = await core.call("items.get", { ids: [...ids] });
    return ids.flatMap((id) => items.find((i) => i.id === id) ?? []);
  };
  const find = async (
    filter: { color?: RGB24; text?: string; collectionIds?: [string] },
    sort?: "best_match",
  ) => {
    const { rows } = await core.call("items.query", {
      limit: 500,
      filter: filter as Record<string, never>,
      ...(sort && { sort }),
    });
    return read(rows.map(([id]) => id));
  };

  const all = await find({});
  // The picture the page follows from step to step.
  const followed = (all.find((i) => fileOf(i) === home.picture) ?? all[0]) as Item;
  const name = fileOf(followed);

  // By color: those the library offers, and the one the page starts with.
  const start = Number.parseInt(home.color.slice(1), 16);
  const offered = (await core.call("library.colors", {})).colors.map((c) => c.color);
  const colors = new Map<RGB24, string[]>();
  for (const color of new Set([start, ...offered]))
    colors.set(color, (await find({ color })).map(fileOf));
  const starts = colors.get(start)?.length ?? 0;
  look(starts >= LEAST_FOUND, `the color ${home.color} finds ${starts} pictures (home.color)`);

  // By word, in the order the window gives it. One of the answers has the word only in what the
  // Mac read from its picture.
  const found = await find({ text: home.word }, "best_match");
  const ids = found.map((i) => i.id);
  const { matches } =
    ids.length > 0 ? await core.call("items.matches", { ids, text: home.word }) : { matches: [] };
  const readIn = found.findLast((i) =>
    matches.some((m) => m.id === i.id && pictureTextOnly(m) !== null),
  );
  look(found.length >= LEAST_FOUND, `"${home.word}" finds ${found.length} pictures (home.word)`);
  look(readIn, `no picture has "${home.word}" only in the words read from it (home.word, fix)`);

  // What the film looks for, and goes to.
  const { film } = home;
  const filmed = (await find({ text: film.word }, "best_match")).map(fileOf);
  look(
    filmed.length >= LEAST_FOUND && filmed.includes(film.open),
    `"${film.word}" finds ${filmed.length} pictures, ${film.open} ${filmed.includes(film.open) ? "among" : "not among"} them (home.film)`,
  );

  // By likeness to that picture.
  const near = await core.call("items.similar", { id: followed.id, limit: 200 });
  const alike = await read(near.rows.map(([id]) => id));
  look(alike.length >= LEAST_FOUND, `${alike.length} pictures are like ${name}`);

  // Sort, as the app does it: the newest in the Inbox first, then whichever it brings next.
  const { collections } = store.getSnapshot();
  const shelves: Shelf[] = [];
  const first: Sorted = { core, store, state: await sorted(store) };
  const second = { ...first };
  look(
    first.state.current?.id === followed.id,
    `${name} is not the newest in the Inbox, so Sort does not start with it (home.picture, inbox, order)`,
  );
  const offer = first.state.current?.offer;
  look(offer, `the app offers no collection for ${name} (inbox, collections)`);
  if (offer) {
    for (const wanted of [offer.name, ...home.shelves.filter((n) => n !== offer.name)]) {
      const c = collections.find((other: Collection) => other.name === wanted);
      look(c, `there is no collection "${wanted}" (home.shelves)`);
      if (c)
        shelves.push({ name: c.name, files: (await find({ collectionIds: [c.id] })).map(fileOf) });
    }
    Object.assign(second, await open());
    const file = (itemIds: readonly ItemID[]) =>
      second.core.call("collections.addItems", { id: offer.id, itemIds: [...itemIds] });
    second.state = await sorted(second.store, file);
    const next = second.state.current?.item;
    look(
      second.state.current?.offer,
      `after ${name} the app brings ${next ? fileOf(next) : "nothing"}, and offers no collection ` +
        "for it (inbox: file that one, or put one there that looks more like it)",
    );
  }

  // The board: the page puts its last picture into the first row, between two others.
  const { boards } = await core.call("boards.list", {});
  const board = boards.find((b) => b.name === home.board)?.id;
  look(board, `there is no board "${home.board}" (home.board, boards)`);
  if (board) {
    const { nodes } = await core.call("boards.get", { id: board });
    const row = nodes.filter((n) => n.y < 1).sort((a, b) => a.x - b.x);
    const last = nodes.reduce((a, b) => (b.z > a.z ? b : a));
    const place = row.indexOf(last);
    look(
      place > 0 && place < row.length - 1,
      `the last picture of the board "${home.board}" is not between two others of its first row (boards)`,
    );
  }

  // The board whose pictures say what they are there for.
  const said = boards.find((b) => b.name === home.said.board)?.id;
  look(said, `there is no board "${home.said.board}" (home.said, boards)`);
  const heard = said ? await readings(core, said, home.said.pictures) : [];
  for (const [i, one] of heard.entries())
    look(one, `"${home.said.board}" does not say what ${home.said.pictures[i]} is for (home.said)`);

  const wall = await everything(core, read);

  if (!offer || !readIn || !board || !said || problems.length > 0)
    throw new Error(
      `the home page does not fit the sample set. Look at brand/samples/picks.ts:\n${problems
        .map((p) => `  - ${p}`)
        .join("\n")}`,
    );
  return {
    core,
    store,
    collections,
    all,
    followed,
    start,
    offered,
    colors,
    word: home.word,
    found,
    readIn,
    alike,
    sort: [first, second],
    shelves,
    board,
    said,
    heard: heard.flatMap((one) => one ?? []),
    session: await agent(offer.name),
    wall,
  };
}

/**
 * All of the library in the three orders of See Everything, as the app asks for them. The page lays
 * it out and draws it with the app's own code (client/home/wall.ts).
 */
async function everything(core: CoreClient, read: (ids: readonly ItemID[]) => Promise<Item[]>) {
  const rowsBy = async (sort: ItemSort) =>
    (await core.call("items.query", { limit: 500, sort })).rows;
  const color = await rowsBy("by_color");
  const items = await read(color.map(([id]) => id));
  const place = new Map(color.map(([id], i) => [id, i]));
  const inOrder = async (sort: ItemSort) =>
    (await rowsBy(sort)).map(([id]) => place.get(id) as number);
  const days = new Map(library.items.map((i) => [i.file, Math.round(i.age / DAY)]));
  const starts = await familyStarts(
    color.length,
    askFamilies((i) => (color[i] as (typeof color)[number])[0], read),
  );
  return {
    /** By color: each one's file, its width over its height, its color, and how many days ago it was saved. */
    pictures: items.map((item) => {
      const file = fileOf(item);
      const shape = Number((item.width / item.height).toFixed(4));
      return [file, shape, item.color ?? 0, days.get(file) ?? 0] as const;
    }),
    starts: [...starts],
    likeness: await inOrder("by_likeness"),
    time: await inOrder("oldest"),
  };
}
export type WallFacts = Awaited<ReturnType<typeof everything>>;

/**
 * What an agent reads of some pictures on a board, as `get_references` answers (SquurlMCP,
 * ReferencesTool.swift): what each is there for, in the person's words, and its colors with their
 * shares in percent. Null for one of which nothing is said.
 */
async function readings(core: CoreClient, id: BoardID, files: readonly string[]) {
  const { nodes } = await core.call("boards.get", { id });
  const ids = nodes.flatMap((n) => n.item?.itemId ?? []);
  const { items } = await core.call("items.get", { ids });
  return Promise.all(
    files.map(async (file) => {
      const item = items.find((i) => fileOf(i) === file);
      const node = nodes.find((n) => item && n.item?.itemId === item.id);
      const take = node?.item?.take;
      if (!item || !node || !take) return null;
      const { parts } = await core.call("items.partColors", { parts: [{ id: item.id }] });
      return {
        item,
        node,
        lead: takeLead(take),
        words: take.words ?? "",
        avoid: isNotThis(take),
        colors: (parts[0]?.palette ?? []).map(({ color, share }) => ({
          hex: hex(color),
          share: Math.max(1, Math.round(share / 10)),
        })),
      };
    }),
  );
}

/**
 * Sort once it knows what it brings and what it offers for it; with `file`, after the first has
 * gone where it was offered to.
 */
async function sorted(
  store: LibraryStore,
  file?: (ids: readonly ItemID[]) => Promise<unknown>,
): Promise<SortingSnapshot> {
  const sorting = new Sorting(store);
  sorting.start();
  const known = async (after?: ItemID) => {
    for (let i = 0; i < 400; i++) {
      const now = sorting.getSnapshot();
      if (now.finished || (now.current?.settled && now.current.id !== after && now.left !== null))
        return now;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("the sample library: Sort brought nothing");
  };
  try {
    const first = await known();
    const { current } = first;
    if (!file || !current?.offer) return first;
    await sorting.settle(current.offer.id, file);
    return await known(current.id);
  } finally {
    sorting.dispose();
  }
}

/**
 * What an agent changed, in the core's own words: on a library that lacks one collection, it makes
 * the collection, files its pictures there and tags them.
 */
async function agent(name: string): Promise<ActivitySession> {
  const inside = (i: { collections?: string[] }) => i.collections?.includes(name);
  const files = new Set(library.items.filter(inside).map((i) => i.sourceUrl));
  const mock = new MockLibrary({
    agentAccess: true,
    library: {
      ...library,
      collections: library.collections.filter((c) => c.name !== name && c.parent !== name),
      items: library.items.map((i) =>
        inside(i) ? { ...i, collections: i.collections?.filter((c) => c !== name) ?? [] } : i,
      ),
    },
  });
  const app = createCoreClient(inProcessTransport(mock.connect()));
  const filer = createCoreClient(
    inProcessTransport(mock.connect({ name: FILER.name, kind: "agent" })),
  );

  const { rows } = await app.call("items.query", { limit: 500 });
  const { items } = await app.call("items.get", { ids: rows.map(([id]) => id) });
  const itemIds = items.filter((i) => files.has(i.sourceUrl)).map((i) => i.id);
  const { batch: batchId } = FILER;
  const { collection } = await filer.call("collections.create", { name }, { batchId });
  await filer.call("collections.addItems", { id: collection.id, itemIds }, { batchId });
  const tag = name.toLowerCase().replace(/s$/, "");
  await filer.call("tags.add", { itemIds, name: tag }, { batchId });

  const activity = new ActivityStore(app);
  await activity.start();
  const [done] = activity.getSnapshot().sessions;
  activity.dispose();
  if (!done) throw new Error("the sample library: an agent's session is not listed");
  // At the page's times: in the library made here all of it took a moment.
  const { day, times } = FILER;
  return {
    ...done,
    startedAt: at(day, times.at(-1) as string),
    changes: done.changes.map((c, i) => ({ ...c, at: at(day, times[i] as string) })),
  };
}
