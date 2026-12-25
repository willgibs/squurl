// The mock's place: a disk that goes and comes, a library that is gone, and one that moves.
import type { Event, Relocation } from "@squurl/api/types";
import {
  type CoreClient,
  type CoreError,
  createCoreClient,
  inProcessTransport,
} from "@squurl/core-client";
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
const settle = () => new Promise((r) => setTimeout(r, 5));

async function moved(app: CoreClient, path: string): Promise<Relocation> {
  const { relocation } = await app.call("place.look", { path });
  await settle();
  await app.call("place.move", { id: relocation.id });
  await settle();
  await settle();
  await settle();
  const now = (await app.call("place.get")).relocation;
  if (!now) throw new Error("it was put away");
  return now;
}

test("while its disk is away the library is locked, and opens by itself when it comes", async () => {
  const { app, agent, heard, others, place } = setUp();
  await moved(app, "/Volumes/T7/Squurl");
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
  await moved(app, "/Volumes/T7/Squurl");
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
  await moved(app, "/Volumes/T7/Squurl");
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

test("a move to another disk is cut short when that disk goes, and goes on when it is back", async () => {
  const { app, lib, place } = setUp();
  place.held = true;
  const { relocation } = await app.call("place.look", { path: "/Volumes/T7" });
  await settle();
  await app.call("place.move", { id: relocation.id });
  place.step(1000);
  place.disconnect("T7");
  expect(await app.call("place.get")).toMatchObject({
    place: { state: "open" },
    relocation: { state: "cut_short", why: "disk_away", copied: 1000 },
  });
  place.connect("T7");
  expect((await app.call("place.get")).relocation).toMatchObject({ state: "moving", copied: 1000 });
  place.step();
  place.step();
  expect(await app.call("place.get")).toMatchObject({
    place: { state: "open", displayPath: "/Volumes/T7/Main.squurllibrary" },
    relocation: { state: "ended", end: "done", old: "in_trash", to: { folder: "T7" } },
  });
  expect(lib.service.storage.displayPath).toBe("/Volumes/T7/Main.squurllibrary");
});

test("what stands in the way is said, and the move is refused with the same word", async () => {
  const { app, lib, place } = setUp();
  lib.service.storage.bytes = 41_200_000_000;
  place.disks.push({ name: "NAS", at: "/Volumes/NAS", free: 9e12, network: true });
  place.disks.push({ name: "Stick", at: "/Volumes/Stick", free: 12e9, fragile: true });
  const cases = [
    ["/Volumes/NAS/Work", "network"],
    ["/Volumes/Stick", "no_room"],
    [`${lib.home}/Library/Mobile Documents/com~apple~CloudDocs`, "cloud"],
    [`${lib.home}/Pictures/Squurl`, "same_place"],
  ] as const;
  for (const [path, blocked] of cases) {
    const { relocation } = await app.call("place.look", { path });
    await settle();
    expect((await app.call("place.get")).relocation, path).toMatchObject({
      state: "ready",
      blocked,
    });
    expect(await refused(app.call("place.move", { id: relocation.id })), path).toMatchObject({
      code: "CONFLICT",
      details: { reason: blocked },
    });
  }
});
