// What a scenario cannot show of a move on the mock: a stop in the middle, and a move held for a story.
import type { ActivityID, Event, MoveID } from "@squurl/api/types";
import { expect, test } from "vitest";
import { createMockCore, MOCK_GIVEN, type MockFile } from "./index.ts";

const many = (n: number): MockFile[] =>
  Array.from({ length: n }, (_, i) => ({ path: `Years/${i % 7}/${i}.jpg`, broken: i === 5 }));

async function ready(files: readonly MockFile[]) {
  const core = createMockCore({ items: 0 });
  core.library.give(files);
  const heard: Event[] = [];
  core.library.connect().subscribe((e) => heard.push(e));
  const { move } = await core.call("moves.look", { paths: [`${MOCK_GIVEN}/Years`] });
  const now = async () => (await core.call("moves.list", {})).moves[0];
  await expect.poll(async () => (await now())?.state).toBe("ready");
  return { core, heard, id: move.id as MoveID, batchId: move.batchId, now };
}

test("a stop keeps the parts that came in, and one undo takes them back", async () => {
  const { core, id, batchId, now } = await ready(many(250));
  core.library.moves.held = true;
  await core.call("moves.start", { id });
  core.library.moves.step();
  expect(await now()).toMatchObject({ state: "moving", progress: { total: 250, done: 100 } });
  await core.call("moves.stop", { id });
  expect(await now()).toMatchObject({
    state: "ended",
    end: "stopped",
    progress: { done: 100, added: 100 },
  });
  expect((await core.call("items.query", {})).total).toBe(100);
  await core.call("history.undo", { target: { kind: "batch", id: batchId } });
  expect((await core.call("items.query", {})).total).toBe(0);
  expect((await core.call("collections.list", {})).collections).toEqual([]);
});

test("a large move goes back in parts, says so, and cannot be done again", async () => {
  const { core, heard, id, batchId, now } = await ready(many(320));
  await core.call("moves.start", { id });
  await expect.poll(async () => (await now())?.state).toBe("ended");
  // Put away, it is listed again while it goes.
  await core.call("moves.stop", { id });
  heard.length = 0;
  const { activityIds } = await core.call("history.undo", {
    target: { kind: "batch", id: batchId },
  });
  const states = heard.flatMap((e) => (e.event === "move.changed" ? [e.move?.state] : []));
  expect(states).toEqual(["taking_back", "ended"]);
  const back = { total: 319, done: 319, stayed: 0 };
  expect(await now()).toMatchObject({ id, state: "ended", end: "taken_back", back });
  const redo = { target: { kind: "activity", id: activityIds[0] as ActivityID } } as const;
  await expect(core.call("history.undo", redo)).rejects.toMatchObject({
    code: "CONFLICT",
    error: { details: { reason: "bring_in_again" } },
  });
  const { activities } = await core.call("history.list", { limit: 1 });
  expect(activities[0]).toMatchObject({ command: "history.undo", cannotUndo: "bring_in_again" });
});

test("an undo of a move that is still coming in stops it first", async () => {
  const { core, id, batchId, now } = await ready(many(250));
  core.library.moves.held = true;
  await core.call("moves.start", { id });
  core.library.moves.step();
  await core.call("history.undo", { target: { kind: "batch", id: batchId } });
  core.library.moves.step();
  expect(await now()).toMatchObject({ state: "ended", end: "taken_back" });
  expect((await core.call("items.query", {})).total).toBe(0);
});

test("a file that cannot be added is counted and named, and the rest comes in", async () => {
  const { core, heard, id, now } = await ready(many(8));
  await core.call("moves.start", { id });
  await expect.poll(async () => (await now())?.state).toBe("ended");
  expect((await now())?.progress).toEqual({ total: 8, done: 8, added: 7, there: 0, failed: 1 });
  const { files } = await core.call("moves.files", { id, group: "failed" });
  expect(files).toEqual([{ name: "5.jpg", folder: "5" }]);
  const states = heard.flatMap((e) => (e.event === "move.changed" ? [e.move?.state] : []));
  expect(states).toEqual(["ready", "moving", "ended"]);
});

test("agents hear nothing of a move", async () => {
  const core = createMockCore({ items: 0, agentAccess: true });
  core.library.give(many(3));
  const heard: string[] = [];
  for (const kind of ["agent", "extension", "cli"] as const)
    core.library.connect({ kind, name: kind }).subscribe((e) => {
      if (e.event === "move.changed") heard.push(kind);
    });
  await core.call("moves.look", { paths: [`${MOCK_GIVEN}/Years`] });
  await expect.poll(() => heard).toEqual(["cli"]);
});

test("what somebody hides in an Eagle library after the count stays out", async () => {
  const core = createMockCore({ items: 0 });
  const root = `${MOCK_GIVEN}/Work.library`;
  const files = (records: object[], password = ""): MockFile[] => [
    {
      path: "Work.library/metadata.json",
      text: `{"folders":[{"id":"F","password":"${password}"}]}`,
    },
    ...records.flatMap((record, i) => [
      { path: `Work.library/images/K${i}.info/a.gif`, color: `#00000${i}` },
      {
        path: `Work.library/images/K${i}.info/metadata.json`,
        text: JSON.stringify({ name: "a", ext: "gif", ...record }),
      },
    ]),
  ];
  const look = async (given: MockFile[]) => {
    core.library.give(given);
    const { move } = await core.call("moves.look", { paths: [root] });
    await expect.poll(async () => (await now())?.state).toBe("ready");
    return move.id;
  };
  const now = async () => (await core.call("moves.list", {})).moves[0];
  const id = await look(files([{}, {}, { folders: ["F"] }]));
  core.library.give(files([{}, { isDeleted: true }, { folders: ["F"] }], "x"));
  await core.call("moves.start", { id });
  await expect.poll(async () => (await now())?.state).toBe("ended");
  expect(await now()).toMatchObject({
    end: "done",
    leftOut: { trashed: 1, locked: 1 },
    progress: { total: 1, done: 1, added: 1, failed: 0 },
  });
  // Without its list nobody can say what is hidden.
  const next = await look(files([{}, {}]));
  core.library.give(files([{}, {}]).slice(1));
  await core.call("moves.start", { id: next });
  await expect.poll(async () => (await now())?.state).toBe("ended");
  expect(await now()).toMatchObject({ end: "folder_gone", progress: { done: 0 } });
});
