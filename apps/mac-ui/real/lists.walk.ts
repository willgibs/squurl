import {
  anyChange,
  dice,
  freshSeed,
  KINDS,
  type Kind,
  plainLists,
  settled,
  UNDOES_AMONG,
} from "../../../packages/data/src/anyChange.fixture.ts";
import { ItemQuery, LibraryStore } from "../../../packages/data/src/index.ts";
import { shows } from "./look.ts";
import { added, expect, test } from "./rig.ts";

const CHANGES = 300;

// The interface knows by itself which saves are in a plain list and which comes first
// (packages/data/src/plainList.ts), so that a change is followed without reading the list again. The
// rule is the core's, and here the two are held to each other.
test("whatever changes, the lists that follow it are the lists the core has", async ({
  squurl,
}) => {
  const { core } = squurl;
  const notes = (part: number) =>
    Array.from({ length: 16 }, (_, i) => ({ kind: "note" as const, text: `Slip ${part}.${i}` }));
  const ids = await added(squurl, ...notes(0));
  const collection = (await core.call("collections.create", { name: "Chairs" })).collection.id;
  const tag = (await core.call("tags.add", { name: "tag 0", itemIds: ids.slice(0, 9) })).tag.id;
  // So many more, one after the other, that no undo reaches the collection and the tag.
  for (let part = 1; part <= UNDOES_AMONG; part++)
    ids.push(...(await added(squurl, ...notes(part))));
  const filed = { collection, tag };

  const store = new LibraryStore(core);
  await store.start();
  const lists: ItemQuery[] = [];
  for (const query of plainLists(filed)) {
    const list = new ItemQuery(core, query, { pageSize: 5 });
    let cursor: string | null = null;
    do cursor = (await list.page(cursor, new AbortController().signal)).nextCursor;
    while (cursor !== null);
    lists.push(list);
  }
  store.onItemsChanged((change) => {
    for (const list of lists) list.changed(change);
  });

  const seed = freshSeed();
  const roll = dice(seed);
  const wait = () => new Promise((done) => setTimeout(done, 50));
  const done = new Set<Kind | null>();
  for (let step = 0; step < CHANGES; step++) {
    done.add(await anyChange(core, roll, step, ids, filed));
    // Some changes come while the one before is still being read.
    if (roll(3) === 0) continue;
    const apart = await settled(core, lists, 400, wait);
    expect(apart, `SQUURL_SEED=${seed}, change ${step}`).toEqual([]);
  }
  expect(
    KINDS.filter((kind) => !done.has(kind)),
    `SQUURL_SEED=${seed}, never done`,
  ).toEqual([]);
  // And the window, which followed them as well.
  const { total } = await core.call("items.query", { limit: 1 });
  await shows(squurl, total);
  for (const list of lists) list.dispose();
  store.dispose();
});
