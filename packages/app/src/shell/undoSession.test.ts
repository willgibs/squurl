import type { ActivityID, BatchID, BoardID } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { expect, it, vi } from "vitest";
import { LONG_MS, UndoSession } from "./undoSession.ts";
import type { Toasts } from "./useUndoLog.ts";

/**
 * A core that keeps numbers by name. Each change says what it was before; undoing one is a change
 * of its own, which can be undone in turn, and is refused once the number was changed since.
 */
function setup() {
  const values = new Map<string, number>();
  const changes = new Map<string, { key: string; from: number; to: number }>();
  /** The changes of each undo, by the batch it was sent with. */
  const batches = new Map<string, string[]>();
  /** Batches whose record the core no longer keeps. */
  const gone = new Set<string>();
  /** The undos the core was asked for. */
  const asked: string[] = [];
  /** Whether the board has no room for what an undo would bring back. */
  const full = { now: false };
  /** What an undo waits for before it is answered. */
  const slow: { until?: Promise<void> } = {};
  const set = (key: string, to: number): ActivityID => {
    const id = `act_${changes.size + 1}`;
    changes.set(id, { key, from: values.get(key) ?? 0, to });
    values.set(key, to);
    return id as ActivityID;
  };
  const client = {
    call: async (
      command: string,
      { target }: { target: { id: string } },
      { batchId }: { batchId: string },
    ) => {
      if (command !== "history.undo") throw new Error(command);
      asked.push(target.id);
      await slow.until;
      if (gone.has(target.id))
        throw new CoreError({ code: "NOT_FOUND", message: "nothing to undo", retryable: false });
      const parts = (batches.get(target.id) ?? [target.id]).map((id) => changes.get(id));
      if (full.now)
        throw new CoreError({
          code: "CONFLICT",
          message: "full",
          details: { reason: "board_full", of: "words", limit: 1_000_000 },
          retryable: false,
        });
      if (parts.some((c) => !c || values.get(c.key) !== c.to))
        throw new CoreError({
          code: "CONFLICT",
          message: "changed since",
          details: { reason: "changed_since" },
          retryable: false,
        });
      const activityIds = parts.reverse().flatMap((c) => (c ? [set(c.key, c.from)] : []));
      batches.set(batchId, activityIds);
      return { undone: [], activityIds };
    },
  } as unknown as CoreClient;
  const said: string[] = [];
  const closed: string[] = [];
  const toasts = {
    add: ({ title, description }: { title: string; description?: string[] }) =>
      `t${said.push([title, ...(description ?? [])].join(" / "))}`,
    close: (id: string) => closed.push(said[Number(id.slice(1)) - 1] as string),
  } as unknown as Toasts;
  const session = new UndoSession(toasts, (text) => said.push(text));
  const board = "brd_a" as BoardID;
  const move = (key: string, to: number) =>
    session.record(client, [set(key, to)], { board, gesture: true });
  /** Until what was sent has been answered. */
  const settled = () => new Promise((r) => setTimeout(r, 5));
  return {
    client,
    session,
    said,
    closed,
    board,
    set,
    /** One action of several changes, as one batch. */
    action: (id: string, parts: Record<string, number>) => {
      batches.set(
        id,
        Object.entries(parts).map(([key, to]) => set(key, to)),
      );
      session.record(client, { kind: "batch", id: id as BatchID }, {});
    },
    slow,
    gone,
    asked,
    move,
    full,
    at: (key: string) => values.get(key),
    settled,
  };
}

it("undoes and does again what was done on a board, in order", async () => {
  const { client, session, said, board, move, at, settled } = setup();
  move("a", 500);
  move("a", 900);
  session.undoLatest(client, board);
  session.undoLatest(client, board);
  await settled();
  expect(at("a")).toBe(0);
  expect(session.latest(client, board)).toBeUndefined();
  session.redoLatest(client, board);
  await settled();
  expect(at("a")).toBe(500);
  session.redoLatest(client, board);
  await settled();
  expect(at("a")).toBe(900);
  expect(session.latestUndone(client, board)).toBeUndefined();
  // And the redone one can be undone once more.
  session.undoLatest(client, board);
  await settled();
  expect(at("a")).toBe(500);
  expect(said).toEqual(["Undone", "Undone", "Redone", "Redone", "Undone"]);
});

it("keeps an undo that a full board refused, for there can be room again", async () => {
  const { client, session, said, board, move, full, at, settled } = setup();
  move("a", 500);
  full.now = true;
  session.undoLatest(client, board);
  await settled();
  expect(at("a")).toBe(500);
  expect(said).toEqual([
    "Could not undo: the texts on a board hold at most 1,000,000 characters together, so some words have to go first",
  ]);
  full.now = false;
  session.undoLatest(client, board);
  await settled();
  expect(at("a")).toBe(0);
});

it("keeps Undo to what is on screen: the board that is open, or everything but gestures", async () => {
  const { client, session, board, set, move, at, settled } = setup();
  move("a", 700);
  session.record(client, [set("trash", 1)], {});
  expect(session.latest(client, "brd_b" as BoardID)).toBeUndefined();
  // In the library, the gesture on the board is passed over.
  session.undoLatest(client, null);
  await settled();
  expect([at("a"), at("trash")]).toEqual([700, 0]);
  expect(session.latest(client, null)).toBeUndefined();
  expect(session.latest(client, board)).toBeDefined();
});

it("does nothing again once something else was done", async () => {
  const { client, session, board, move, settled } = setup();
  move("a", 500);
  session.undoLatest(client, board);
  await settled();
  expect(session.latestUndone(client, board)).toBeDefined();
  move("b", 40);
  expect(session.latestUndone(client, board)).toBeUndefined();
});

it("says why an undo is refused once the same thing has changed, and reaches the one before", async () => {
  const { client, session, said, board, set, move, at, settled } = setup();
  move("b", 300);
  move("a", 500);
  set("a", 1234);
  session.undoLatest(client, board);
  await settled();
  expect(at("a")).toBe(1234);
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(/^Could not undo: .*changed/);
  session.undoLatest(client, board);
  await settled();
  expect(at("b")).toBe(0);
});

it("takes a new board's first name back with its making", async () => {
  const { client, session, board, set, at, settled } = setup();
  session.record(client, [set("made", 1)], { board });
  expect(session.join(client, board, [set("name", 1)])).toBe(true);
  session.undoLatest(client, board);
  await settled();
  expect([at("made"), at("name")]).toEqual([0, 0]);
  session.redoLatest(client, board);
  await settled();
  expect([at("made"), at("name")]).toEqual([1, 1]);
});

it("tells the menu bar when there is something to undo or redo", async () => {
  const { client, session, board, move, settled } = setup();
  const heard: string[] = [];
  session.onChange(() =>
    heard.push(`${!!session.latest(client, board)} ${!!session.latestUndone(client, board)}`),
  );
  move("a", 500);
  session.undoLatest(client, board);
  await settled();
  session.redoLatest(client, board);
  await settled();
  expect(heard).toEqual(["true false", "false true", "false false", "true false"]);
});

it("undoes an action of several calls whole and does it again whole", async () => {
  const { client, session, said, action, at, settled } = setup();
  action("bat_a", { a: 1, b: 2, c: 3 });
  const all = () => [at("a"), at("b"), at("c")];
  session.undoLatest(client, null);
  await settled();
  expect(all()).toEqual([0, 0, 0]);
  session.redoLatest(client, null);
  await settled();
  expect(all()).toEqual([1, 2, 3]);
  session.undoLatest(client, null);
  await settled();
  expect(all()).toEqual([0, 0, 0]);
  expect(said).toEqual(["Undone", "Redone", "Undone"]);
});

it("leaves a refused action as it was, and Undo tries it again once what stood before it is gone", async () => {
  const { client, session, said, action, set, at, settled } = setup();
  action("bat_a", { a: 1, b: 2 });
  set("a", 9);
  session.undoLatest(client, null);
  await settled();
  expect([at("a"), at("b")]).toEqual([9, 2]);
  expect(said).toEqual(["Could not undo: it was changed again since"]);
  set("a", 1);
  session.undoLatest(client, null);
  await settled();
  expect([at("a"), at("b")]).toEqual([0, 0]);
});

it("reaches what came before an action that was refused twice in a row, and says so first", async () => {
  const { client, session, said, closed, action, set, at, settled } = setup();
  action("bat_a", { a: 1 });
  action("bat_b", { b: 1 });
  set("b", 9);
  for (let press = 0; press < 3; press++) {
    session.undoLatest(client, null);
    await settled();
  }
  expect([at("a"), at("b")]).toEqual([0, 9]);
  const refusal = "Could not undo: it was changed again since";
  expect(said).toEqual([
    refusal,
    `${refusal} / The next Undo takes back the change before it`,
    "Undone",
  ]);
  // Neither stands there once it is no longer so.
  expect(closed).toEqual(said.slice(0, 2));
  expect(session.latest(client, null)).toBeUndefined();
});

it("promises no change before a refused one when there is none", async () => {
  const { client, session, said, action, set, settled } = setup();
  action("bat_a", { a: 1 });
  set("a", 9);
  for (let press = 0; press < 2; press++) {
    session.undoLatest(client, null);
    await settled();
  }
  expect(said).toEqual(Array(2).fill("Could not undo: it was changed again since"));
});

it("starts counting refusals anew once an action was undone or done again", async () => {
  const { client, session, action, set, at, settled } = setup();
  action("bat_a", { a: 1 });
  action("bat_b", { b: 1 });
  /** Refused once, as `b` was changed since, and sent again once that is taken back. */
  const twice = async (send: "undoLatest" | "redoLatest") => {
    const was = at("b") as number;
    set("b", 9);
    session[send](client, null);
    await settled();
    expect(at("b")).toBe(9);
    set("b", was);
    session[send](client, null);
    await settled();
  };
  await twice("undoLatest");
  expect(at("b")).toBe(0);
  await twice("redoLatest");
  expect(at("b")).toBe(1);
  await twice("undoLatest");
  expect([at("a"), at("b")]).toEqual([1, 0]);
});

it("goes on at once to what came before an action whose record is gone", async () => {
  const { client, session, said, action, gone, at, settled } = setup();
  action("bat_a", { a: 1 });
  action("bat_b", { b: 1 });
  gone.add("bat_b");
  session.undoLatest(client, null);
  await settled();
  expect(said).toEqual([
    "Could not undo: nothing is left to undo / The next Undo takes back the change before it",
  ]);
  expect([at("a"), at("b")]).toEqual([1, 1]);
  session.undoLatest(client, null);
  await settled();
  expect([at("a"), at("b")]).toEqual([0, 1]);
});

it("says that a long undo is on its way, and starts nothing behind it", async () => {
  vi.useFakeTimers();
  try {
    const { client, session, said, closed, action, at, slow, asked } = setup();
    action("bat_a", { a: 1 });
    action("bat_b", { b: 1 });
    action("bat_c", { c: 1 });
    let answer = () => {};
    slow.until = new Promise((r) => {
      answer = r;
    });
    // Two presses at once are two undos, as ever.
    session.undoLatest(client, null);
    session.undoLatest(client, null);
    await vi.advanceTimersByTimeAsync(LONG_MS - 1);
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(said).toEqual(["Undoing…"]);
    session.undoLatest(client, null);
    session.redoLatest(client, null);
    expect(said.slice(1)).toEqual(Array(2).fill("Undoing… / Try again once this is done"));
    answer();
    await vi.advanceTimersByTimeAsync(LONG_MS);
    expect([at("a"), at("b"), at("c")]).toEqual([1, 0, 0]);
    expect(asked).toEqual(["bat_c", "bat_b"]);
    expect(closed).toEqual(["Undoing…"]);
    session.undoLatest(client, null);
    await vi.advanceTimersByTimeAsync(LONG_MS);
    expect(at("a")).toBe(0);
    expect(said.at(-1)).toBe("Undone");
  } finally {
    vi.useRealTimers();
  }
});

it("takes the toasts of earlier changes along, and never one of a later change", async () => {
  const { client, session, closed, board, set, at, settled } = setup();
  const offered = (key: string, on?: typeof board) => {
    const change = session.record(client, [set(key, 1)], { board: on });
    if (change) session.offer(change, `Set ${key}`, "Undo");
  };
  offered("a");
  offered("b", board);
  offered("c");
  // From the board: its own change, made before the last one elsewhere. The oldest goes first.
  session.undoLatest(client, board);
  await settled();
  expect(closed).toEqual(["Set a", "Set b"]);
  // What has no toast any more can be undone all the same.
  session.undoLatest(client, null);
  session.undoLatest(client, null);
  await settled();
  expect([at("a"), at("b"), at("c")]).toEqual([0, 0, 0]);
  expect(closed).toEqual(["Set a", "Set b", "Set c"]);
});

it("passes over a change that was undone from somewhere else", async () => {
  const { client, session, action, asked, at, settled } = setup();
  action("bat_a", { a: 1 });
  action("bat_b", { b: 1 });
  session.tookBack(client, { kind: "batch", id: "bat_b" as BatchID });
  // One it does not know is no matter.
  session.tookBack(client, { kind: "batch", id: "bat_c" as BatchID });
  session.undoLatest(client, null);
  await settled();
  expect(asked).toEqual(["bat_a"]);
  expect([at("a"), at("b")]).toEqual([0, 1]);
  // It was not undone here, so there is nothing of it to do again.
  session.redoLatest(client, null);
  await settled();
  expect([at("a"), at("b")]).toEqual([1, 1]);
  expect(session.latestUndone(client, null)).toBeUndefined();
});

it("undoes what was counted to a gesture with it, and nothing done since", async () => {
  const { client, session, board, set, at, settled } = setup();
  const placed = set("a", 500);
  session.record(client, [placed], { board, gesture: true });
  const since = set("b", 1);
  session.record(client, [since], { board, gesture: true });
  expect(session.joinTo(client, placed, [set("c", 7)])).toBe(true);
  session.undoLatest(client, board);
  await settled();
  expect([at("a"), at("b"), at("c")]).toEqual([500, 0, 7]);
  session.undoLatest(client, board);
  await settled();
  expect([at("a"), at("b"), at("c")]).toEqual([0, 0, 0]);
  expect(session.latest(client, board)).toBeUndefined();
  // Undone, it takes nothing more.
  expect(session.joinTo(client, placed, [set("c", 8)])).toBe(false);
});
