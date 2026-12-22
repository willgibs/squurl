import type { ActivityID, BoardID } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { expect, it } from "vitest";
import { type Toasts, UndoSession } from "./useUndoLog.ts";

/**
 * A core that keeps numbers by name. Each change says what it was before; undoing one is a change
 * of its own, which can be undone in turn, and is refused once the number was changed since.
 */
function setup() {
  const values = new Map<string, number>();
  const changes = new Map<string, { key: string; from: number; to: number }>();
  /** Whether the board has no room for what an undo would bring back. */
  const full = { now: false };
  const set = (key: string, to: number): ActivityID => {
    const id = `act_${changes.size + 1}`;
    changes.set(id, { key, from: values.get(key) ?? 0, to });
    values.set(key, to);
    return id as ActivityID;
  };
  const client = {
    call: async (command: string, { target }: { target: { id: string } }) => {
      if (command !== "history.undo") throw new Error(command);
      const c = changes.get(target.id);
      if (full.now)
        throw new CoreError({
          code: "CONFLICT",
          message: "full",
          details: { reason: "board_full", of: "words", limit: 1_000_000 },
          retryable: false,
        });
      if (!c || values.get(c.key) !== c.to)
        throw new CoreError({
          code: "CONFLICT",
          message: "changed since",
          details: { reason: "changed_since" },
          retryable: false,
        });
      return { undone: true, activityIds: [set(c.key, c.from)] };
    },
  } as unknown as CoreClient;
  const said: string[] = [];
  const toasts = {
    add: ({ title }: { title: string }) => `t${said.push(title)}`,
    close() {},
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
    board,
    set,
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
