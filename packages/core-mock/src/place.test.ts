// The mock's place: a disk that goes and comes, and a library that is gone.
import type { Event } from "@squurl/api/types";
import { type CoreError, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";

function setUp(items = 4) {
  const lib = new MockLibrary({ items, agentAccess: true });
  const app = createCoreClient(inProcessTransport(lib.connect()));
  const agent = createCoreClient(
    inProcessTransport(lib.connect({ kind: "agent", name: "Reader", scopes: ["read"] })),
  );
  const heard: Extract<Event, { event: "place.changed" }>[] = [];
  app.subscribe((e) => {
    if (e.event === "place.changed") heard.push(e);
  });
  const others: Event[] = [];
  agent.subscribe((e) => {
    others.push(e);
  });
  return { lib, app, agent, heard, others, place: lib.service.place };
}
const onT7 = "/Volumes/T7/Squurl/Main.squurllibrary";
const refused = (call: Promise<unknown>) =>
  call.then(
    () => null,
    (e: CoreError) => e.error,
  );
test("while its disk is away the library is locked, and opens by itself when it comes", async () => {
  const { app, agent, heard, others, place } = setUp();
  place.put("/Volumes/T7/Squurl/Main.squurllibrary");
  place.disconnect("T7");
  const { place: away } = await app.call("place.get");
  expect(away).toEqual({
    state: "disk_away",
    displayPath: onT7,
    disk: { name: "T7", own: false },
  });
  const told = await refused(app.call("library.info"));
  expect(told).toMatchObject({ code: "LIBRARY_LOCKED", details: { reason: "disk_away" } });
  // The service's own commands are answered all the same.
  expect((await app.call("clients.list")).agentAccess).toBe(true);
  const agentTold = JSON.stringify([
    await refused(agent.call("library.info")),
    await refused(agent.call("items.query", {})),
    await refused(agent.call("place.get")),
    others,
  ]);
  expect(agentTold).toContain("disk_away");
  expect(agentTold).not.toContain("T7");
  place.connect("T7");
  expect((await app.call("library.info")).itemCount).toBe(4);
  expect(heard.at(-1)?.place.state).toBe("open");
});

test("a library that is gone is never made anew by itself; a person opens another or a new one", async () => {
  const { app, place } = setUp();
  expect(await refused(app.call("place.openNew"))).toMatchObject({
    details: { reason: "library_open" },
  });
  place.lose();
  expect((await app.call("place.get")).place).toMatchObject({
    state: "not_there",
    found: "nothing",
  });
  expect(await refused(app.call("library.info"))).toMatchObject({
    code: "LIBRARY_LOCKED",
    details: { reason: "not_there" },
  });
  expect(await refused(app.call("place.open", { path: "/Users/you/Desktop" }))).toMatchObject({
    code: "INVALID",
    details: { reason: "not_a_library" },
  });
  place.libraries.add(onT7);
  place.damaged.add(onT7);
  expect(await refused(app.call("place.open", { path: onT7 }))).toMatchObject({
    code: "CONFLICT",
    details: { reason: "not_opened" },
  });
  expect((await app.call("place.get")).place.state).toBe("not_there");
  place.damaged.clear();
  expect((await app.call("place.open", { path: onT7 })).place).toMatchObject({
    state: "open",
    displayPath: onT7,
  });
  expect((await app.call("library.info")).itemCount).toBe(4);
  place.lose();
  await app.call("place.openNew");
  expect((await app.call("library.info")).itemCount).toBe(0);
});

test("the library that was missing is not forgotten when a new one is opened in its stead", async () => {
  const { app, place } = setUp();
  place.put("/Volumes/T7/Squurl/Main.squurllibrary");
  place.disconnect("T7");
  await app.call("place.openNew");
  const [first] = (await app.call("place.get")).earlier ?? [];
  if (!first) throw new Error("it is forgotten");
  const { id } = first;
  expect(first).toEqual({
    id,
    displayPath: onT7,
    disk: { name: "T7", own: false },
    there: false,
  });
  expect(await refused(app.call("place.openEarlier", { id }))).toMatchObject({
    code: "CONFLICT",
    details: { reason: "disk_away" },
  });
  place.connect("T7");
  expect((await app.call("place.get")).earlier).toEqual([{ ...first, there: true }]);
  await app.call("place.openEarlier", { id });
  // It is open, and in the other one there was nothing to remember it for.
  const now = await app.call("place.get");
  expect(now.place).toMatchObject({ state: "open", displayPath: onT7 });
  expect(now.earlier).toBeUndefined();
  expect(await refused(app.call("place.openEarlier", { id }))).toMatchObject({ code: "NOT_FOUND" });
  await app.call("place.forgetEarlier", { id });
});

test("no library that holds something is forgotten, however many are left for another", async () => {
  const { app, place } = setUp();
  const at = async () => ((await app.call("place.get")).earlier ?? []).map((e) => e.displayPath);
  const keep = (text: string) => app.call("items.add", { inputs: [{ kind: "note", text }] });
  place.put("/Volumes/T7/Squurl/Main.squurllibrary");
  place.disconnect("T7");
  const second = (await app.call("place.openNew")).place.displayPath;
  await keep("weeks of work");
  // The second is missing too, and a third is made.
  place.lose();
  const third = (await app.call("place.openNew")).place.displayPath;
  expect(await at()).toEqual([second, onT7]);
  // Back to the first: the third is remembered in its stead.
  await keep("and more");
  place.connect("T7");
  const back = (await app.call("place.get")).earlier?.find((e) => e.displayPath === onT7);
  if (!back) throw new Error("it is forgotten");
  await app.call("place.openEarlier", { id: back.id });
  expect(await at()).toEqual([third, second]);
  // One goes when a person says so, and no other with it.
  const [last] = (await app.call("place.get")).earlier ?? [];
  if (last) await app.call("place.forgetEarlier", { id: last.id });
  expect(await at()).toEqual([second]);
});
