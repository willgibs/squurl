import { InboxFoldersResult } from "@squurl/api";
import type { ClientRecord, Event, WatchedFolder } from "@squurl/api/types";
import { expect, test } from "vitest";
import { MOCK_HOME, MOCK_PHONE_FOLDER, MOCK_WATCHED_FOLDERS, MockLibrary } from "./index.ts";

const home = MOCK_HOME;
const watch = (n: number) => `${home}/Watch/${String(n).padStart(2, "0")}`;

/** The app's session on a mock library, with helpers for the watched folders. */
function app() {
  const lib = new MockLibrary({ items: 0 });
  const session = lib.connect();
  const events: Event[] = [];
  session.subscribe((e) => events.push(e));
  // biome-ignore lint/suspicious/noExplicitAny: test replies are read loosely.
  const call = async (command: string, params: unknown = {}): Promise<any> =>
    session.handle({ v: 1, id: command, command, params } as never);
  const add = async (params: unknown) => (await call("inbox.addFolder", params)).result?.folder;
  const list = async () =>
    (await call("inbox.folders")).result as { folders: WatchedFolder[]; iCloudDrive: string };
  return { lib, call, add, list, events };
}

const refusal = (code: string, reason: string, message: string) => ({
  status: "error",
  error: { code, message, details: { reason } },
});

test("starts empty; a folder is added as round 16 describes it, with its own client", async () => {
  const { call, add, list } = app();
  expect(await list()).toEqual({ folders: [], iCloudDrive: "on" });
  const folder = await add({ path: `${watch(1)}/` });
  expect(folder).toMatchObject({
    path: watch(1),
    displayPath: "~/Watch/01",
    name: "01",
    after: "leave",
    kind: "folder",
    state: "watching",
    added: 0,
    screenshots: false,
  });
  expect(folder.id).toMatch(/^wf_/);
  expect(folder.lastArrivedAt).toBeUndefined();
  const phone = await add({ kind: "phone" });
  expect(phone).toMatchObject({
    displayPath: "iCloud Drive/Shortcuts/Squurl",
    name: "Squurl",
    after: "trash",
    kind: "phone",
  });
  const second = await add({ path: watch(2), after: "trash" });
  expect((await list()).folders.map((f) => f.id)).toEqual([folder.id, second.id, phone.id]);
  const { clients } = (await call("clients.list")).result as { clients: ClientRecord[] };
  const byId = new Map(clients.map((c) => [c.id, c]));
  expect(byId.get(folder.clientId)).toMatchObject({
    kind: "phone",
    name: "01",
    setup: "watch_folder",
    scopes: ["add"],
  });
  expect(byId.get(phone.clientId)).toMatchObject({
    kind: "phone",
    name: "iPhone",
    setup: "iphone",
  });
});

test("refuses each place in the order the contract gives", async () => {
  const { lib, add, call } = app();
  const tries: [string, string, string, string][] = [
    [`${home}/Watch/note.txt`, "INVALID", "not_a_folder", "This is not a folder."],
    [`${home}/Nowhere`, "INVALID", "not_a_folder", "This is not a folder."],
    ["/", "INVALID", "disk_root", "Choose a folder, not a whole disk."],
    [
      home,
      "INVALID",
      "home_folder",
      "Choose a folder inside your home folder, not the home folder itself.",
    ],
    [
      lib.libraryPath,
      "INVALID",
      "inside_library",
      "Squurl cannot watch a folder inside its library.",
    ],
    [
      `${lib.libraryPath}/originals`,
      "INVALID",
      "inside_library",
      "Squurl cannot watch a folder inside its library.",
    ],
    [
      `${home}/Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/Squurl`,
      "INVALID",
      "phone_folder",
      "This folder is for what you save on your iPhone.",
    ],
  ];
  for (const [path, code, reason, message] of tries) {
    expect(await call("inbox.addFolder", { path }), path).toMatchObject(
      refusal(code, reason, message),
    );
  }
  for (let n = 1; n <= 16; n++) await add({ path: watch(n) });
  // already_watched comes before too_many_folders.
  expect(await call("inbox.addFolder", { path: watch(16) })).toMatchObject(
    refusal("CONFLICT", "already_watched", "Squurl already watches this folder."),
  );
  expect(await call("inbox.addFolder", { path: watch(17) })).toMatchObject(
    refusal("INVALID", "too_many_folders", "Squurl can watch at most 16 folders."),
  );
  // The iPhone's entry is beside the sixteen.
  expect(await add({ kind: "phone" })).toMatchObject({ kind: "phone" });
  expect(await call("inbox.addFolder", { path: "/" })).toMatchObject({
    error: { details: { reason: "disk_root" } },
  });
  expect(await call("inbox.addFolder", {})).toMatchObject({ error: { code: "INVALID" } });
});

test("the iPhone: set up once, while iCloud Drive is on, always trash and fixed", async () => {
  const { lib, call, add } = app();
  lib.service.folders.iCloudDrive = "off";
  expect(await call("inbox.addFolder", { kind: "phone" })).toMatchObject(
    refusal(
      "INVALID",
      "icloud_drive_off",
      "Squurl cannot find iCloud Drive’s Shortcuts folder on this Mac.",
    ),
  );
  expect((await call("inbox.folders")).result.iCloudDrive).toBe("off");
  lib.service.folders.iCloudDrive = "on";
  for (const params of [
    { kind: "phone", path: watch(1) },
    { kind: "phone", after: "leave" },
  ]) {
    const r = await call("inbox.addFolder", params);
    expect(r).toMatchObject({ error: { code: "INVALID" } });
    expect(r.error.issues).toHaveLength(1);
  }
  const phone = await add({ kind: "phone", after: "trash" });
  expect(await call("inbox.addFolder", { kind: "phone" })).toMatchObject(
    refusal("CONFLICT", "already_watched", "Squurl already watches this folder."),
  );
  for (const change of [{ after: "leave" }, { path: watch(1) }]) {
    expect(await call("inbox.updateFolder", { id: phone.id, ...change })).toMatchObject(
      refusal("INVALID", "phone_fixed", "The iPhone’s folder cannot be changed."),
    );
  }
});

test("update changes after and the place, keeping the id, count and client", async () => {
  const { call, add } = app();
  const folder = await add({ path: watch(1) });
  await add({ path: watch(2) });
  const after = await call("inbox.updateFolder", { id: folder.id, after: "trash" });
  expect(after.result.folder).toMatchObject({ id: folder.id, after: "trash", path: watch(1) });
  expect(await call("inbox.updateFolder", { id: folder.id, path: watch(2) })).toMatchObject(
    refusal("CONFLICT", "already_watched", "Squurl already watches this folder."),
  );
  expect(await call("inbox.updateFolder", { id: folder.id, path: "/" })).toMatchObject({
    error: { details: { reason: "disk_root" } },
  });
  const moved = (await call("inbox.updateFolder", { id: folder.id, path: watch(3) })).result.folder;
  expect(moved).toMatchObject({
    id: folder.id,
    after: "trash",
    path: watch(3),
    displayPath: "~/Watch/03",
    name: "03",
    clientId: folder.clientId,
  });
  const { clients } = (await call("clients.list")).result as { clients: ClientRecord[] };
  expect(clients.find((c) => c.id === folder.clientId)?.name).toBe("03");
  expect(
    await call("inbox.updateFolder", { id: "wf_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", after: "leave" }),
  ).toMatchObject({ error: { code: "NOT_FOUND" } });
});

test("remove keeps what was added and the client; restore brings the folder back as it was", async () => {
  const { lib, call, add, list } = app();
  const folder = await add({ path: watch(1) });
  const [itemId] = await lib.service.folders.arrive(folder.id, [
    { kind: "url", url: "https://example.com/arrived" },
  ]);
  const removed = (await call("inbox.removeFolder", { id: folder.id })).result.folder;
  expect(removed).toMatchObject({ id: folder.id, added: 1 });
  expect((await list()).folders).toEqual([]);
  expect(await call("items.get", { ids: [itemId] })).toMatchObject({
    result: { items: [{ id: itemId }] },
  });
  const { clients } = (await call("clients.list")).result as { clients: ClientRecord[] };
  expect(clients.some((c) => c.id === folder.clientId)).toBe(true);
  expect(await call("inbox.removeFolder", { id: folder.id })).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
  const restored = (await call("inbox.restoreFolder", { id: folder.id })).result.folder;
  expect(restored).toEqual(removed);
  expect(await call("inbox.restoreFolder", { id: folder.id })).toMatchObject({
    error: { code: "NOT_FOUND" },
  });
  // Removed again, and its place watched again by a fresh add: the restore conflicts.
  await call("inbox.removeFolder", { id: folder.id });
  await add({ path: watch(1) });
  expect(await call("inbox.restoreFolder", { id: folder.id })).toMatchObject(
    refusal("CONFLICT", "already_watched", "Squurl already watches this folder."),
  );
  // A full list refuses the restore of another.
  const other = await add({ path: watch(2) });
  await call("inbox.removeFolder", { id: other.id });
  for (let n = 3; n <= 17; n++) await add({ path: watch(n) });
  expect(await call("inbox.restoreFolder", { id: other.id })).toMatchObject(
    refusal("INVALID", "too_many_folders", "Squurl can watch at most 16 folders."),
  );
});

test("a list written by a newer Squurl is answered and never changed", async () => {
  const { lib, call, add, list } = app();
  const folder = await add({ path: watch(1) });
  await call("inbox.removeFolder", { id: (await add({ path: watch(2) })).id });
  lib.service.folders.newerSettings = true;
  const newer = refusal(
    "CONFLICT",
    "newer_settings",
    "These settings were written by a newer version of Squurl. Update Squurl to change them.",
  );
  for (const [command, params] of [
    ["inbox.addFolder", { path: watch(3) }],
    ["inbox.addFolder", { kind: "phone" }],
    ["inbox.updateFolder", { id: folder.id, after: "trash" }],
    ["inbox.removeFolder", { id: folder.id }],
  ] as const) {
    expect(await call(command, params), command).toMatchObject(newer);
  }
  expect((await list()).folders).toEqual([folder]);
});

test("the round's fixtures: three folders and the iPhone, each with a client", async () => {
  const { lib, call, list } = app();
  lib.service.folders.set([MOCK_PHONE_FOLDER, ...MOCK_WATCHED_FOLDERS]);
  const { folders } = await list();
  expect(folders.map((f) => f.name)).toEqual([
    "Screenshots",
    "Inbound from the team, spring campaign references",
    "Field trip",
    "Squurl",
  ]);
  expect(folders[0]).toMatchObject({
    path: `${home}/Pictures/Screenshots`,
    displayPath: "~/Pictures/Screenshots",
    after: "trash",
    screenshots: true,
    added: 214,
    lastArrivedAt: "2026-12-08T09:12:00.000Z",
  });
  expect(folders[1]).toMatchObject({ after: "leave", added: 37 });
  expect(folders[2]).toMatchObject({ state: "missing" });
  expect(folders[3]).toMatchObject({ kind: "phone", added: 3 });
  const { clients } = (await call("clients.list")).result as { clients: ClientRecord[] };
  for (const f of folders) expect(clients.some((c) => c.id === f.clientId)).toBe(true);
  // Every fixture value is one the contract allows.
  expect(InboxFoldersResult.safeParse((await call("inbox.folders")).result).error).toBeUndefined();
});

test("a hostile path is refused or resolved, never a place outside the table", async () => {
  const { add, call, list } = app();
  const refused: [string, string][] = [
    [`${home}/Watch/01\u0000`, "not_a_folder"],
    [`${home}/Watch/\u202e10`, "not_a_folder"],
    [`${home}/Watch/0\u200b1`, "not_a_folder"],
    [`${home}/Watch/\u041e1`, "not_a_folder"],
    ["Watch/01", "not_a_folder"],
    [`${home}/Watch/01/../..`, "home_folder"],
    [`${home}/../..`, "disk_root"],
  ];
  for (const [path, reason] of refused) {
    expect(await call("inbox.addFolder", { path }), path).toMatchObject({
      status: "error",
      error: { details: { reason } },
    });
  }
  for (const path of ["", `${home}/${"a".repeat(5000)}`]) {
    expect(await call("inbox.addFolder", { path })).toMatchObject({ error: { code: "INVALID" } });
  }
  expect(await add({ path: `${home}/Watch/./02/../01/` })).toMatchObject({
    path: watch(1),
    name: "01",
  });
  expect((await list()).folders.map((f) => f.path)).toEqual([watch(1)]);
});

test("an arrival adds as the folder's client and tells the app alone", async () => {
  const { lib, add, list, events } = app();
  const agent = lib.connect({ kind: "agent", name: "Agent" });
  const heard: Event[] = [];
  agent.subscribe((e) => heard.push(e));
  const folder = await add({ path: watch(1) });
  const ids = await lib.service.folders.arrive(folder.id, [
    { kind: "url", url: "https://example.com/a" },
    { kind: "url", url: "https://example.com/b" },
    { kind: "url", url: "https://example.com/a" },
  ]);
  await new Promise((r) => setTimeout(r, 0));
  // Three files, the third already in the library: three counted, two items.
  expect(ids).toHaveLength(2);
  const arrived = events.filter((e) => e.event === "inbox.arrived");
  expect(arrived).toMatchObject([
    { folderId: folder.id, name: "01", kind: "folder", count: 3, itemIds: ids },
  ]);
  expect(heard.some((e) => e.event === "inbox.arrived")).toBe(false);
  const change = events.find((e) => e.event === "changes");
  expect(change).toMatchObject({ clientId: folder.clientId });
  const [listed] = (await list()).folders;
  expect(listed).toMatchObject({ added: 3, lastArrivedAt: arrived[0]?.at });
});
