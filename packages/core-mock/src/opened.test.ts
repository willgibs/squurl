import type { CollectionID, MoveID } from "@squurl/api/types";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { expect, test } from "vitest";
import { createMockCore } from "./index.ts";
import { MockLibrary } from "./library.ts";
import { openedLibrary } from "./opened.ts";

/** A collection of the sample library, saved as a file and looked at in an empty one. */
async function sent() {
  const sender = createMockCore();
  const { collections } = await sender.call("collections.list");
  const of = collections.filter((c) => !c.parentId).sort((a, b) => b.itemCount - a.itemCount)[0];
  const path = "/tmp/Ring.squurl";
  await sender.call("collections.saveFile", { id: of?.id as CollectionID, path });
  const library = new MockLibrary({ items: 0 });
  library.moves.write(path, sender.library.moves.fileAt(path) as never, true);
  const app = createCoreClient(inProcessTransport(library.connect()));
  const { move } = await app.call("moves.look", { paths: [path] });
  await expect.poll(async () => (await app.call("moves.list", {})).moves[0]?.state).toBe("ready");
  return { sender, of, library, app, id: move.id };
}

test("a file is a library of its own to look around in, and the person's learns nothing", async () => {
  const { sender, of, library, app, id } = await sent();
  const opened = openedLibrary(library, id);
  const looks = createCoreClient(inProcessTransport(opened?.connection as never));
  const theirs = await sender.call("items.query", { filter: { collectionIds: [of?.id as never] } });
  const { total } = await looks.call("items.query", {});
  expect(total).toBeGreaterThan(5);
  expect(total).toBeLessThanOrEqual(theirs.total);
  const { collections } = await looks.call("collections.list");
  expect(collections.filter((c) => !c.parentId).map((c) => c.name)).toEqual([of?.name]);
  expect((await app.call("items.query", {})).total).toBe(0);
  expect((await app.call("moves.list", {})).moves).toHaveLength(1);
});

test("nothing in it can be changed, and it is gone with its move", async () => {
  const { library, app, id } = await sent();
  const looks = createCoreClient(
    inProcessTransport(openedLibrary(library, id)?.connection as never),
  );
  for (const command of ["items.trash", "items.media", "moves.list"] as const)
    await expect(looks.call(command as never, { ids: [] } as never)).rejects.toMatchObject({
      code: "SCOPE_DENIED",
    });
  await app.call("moves.stop", { id });
  expect(openedLibrary(library, id)).toBeUndefined();
  expect(openedLibrary(library, "mov_0" as MoveID)).toBeUndefined();
});
