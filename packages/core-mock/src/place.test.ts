// The mock's place: a disk that goes and comes, and a library that is gone.
import type { Event } from "@squurl/api/types";
import { type CoreError, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { expect, test, vi } from "vitest";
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

test("another library is asked about with nothing changed, and opens beside the one that is left", async () => {
  const { app, heard, place } = setUp();
  place.put(onT7);
  place.known.set(onT7, { changedAt: "2026-12-12T18:00:00.000Z" });
  const [studio, copy] = ["/Volumes/T7/Studio.squurllibrary", "/Volumes/T7/Copy.squurllibrary"];
  place.libraries.add(studio).add(copy);
  place.known.set(copy, { changedAt: "2026-10-03T09:30:00.000Z", copy: true });
  // That it was put there is told first.
  await vi.waitFor(() => expect(heard).toHaveLength(1));
  expect(await app.call("place.about", { path: `${copy}/` })).toEqual({
    displayPath: copy,
    disk: { name: "T7", own: false },
    changedAt: "2026-10-03T09:30:00.000Z",
    copy: true,
    currentChangedAt: "2026-12-12T18:00:00.000Z",
    currentRemembered: true,
  });
  expect(await app.call("place.about", { path: studio })).toMatchObject({ copy: false });
  const reasonOf = async (path: string) => {
    const about = await refused(app.call("place.about", { path }));
    expect(await refused(app.call("place.open", { path }))).toMatchObject({ code: about?.code });
    return about?.details;
  };
  expect(await reasonOf(onT7)).toMatchObject({ reason: "already_open" });
  expect(await reasonOf("/Volumes/T7/Holiday")).toMatchObject({ reason: "not_a_library" });
  // One that does not open leaves the open one as it was.
  place.refusals.set(studio, "It is open elsewhere.");
  expect(await refused(app.call("place.open", { path: studio }))).toMatchObject({
    code: "CONFLICT",
    details: { reason: "not_opened" },
  });
  expect((await app.call("place.get")).place).toMatchObject({ state: "open", displayPath: onT7 });
  expect(heard).toHaveLength(1);
  place.refusals.clear();
  await app.call("place.open", { path: studio });
  const { place: now, earlier } = await app.call("place.get");
  expect(now).toMatchObject({ state: "open", displayPath: studio });
  expect(earlier?.map((one) => one.displayPath)).toEqual([onT7]);
});
