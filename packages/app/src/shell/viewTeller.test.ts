import type { BoardID, CollectionID, ItemID, NodeID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Selection } from "../grid/index.ts";
import { type InFront, RESTS_FOR, type SelectedIn, ViewTeller, viewOf } from "./viewTeller.ts";

const id = (n: number) => `itm_${String(n).padStart(26, "0")}` as ItemID;
const query: InFront["query"] = { filter: { text: "header" }, sort: "newest" };

function gridOf(count: number, selection: Selection<ItemID>, total = count): SelectedIn {
  const ids = Array.from({ length: count }, (_, n) => id(n));
  return { selection, total, rows: { items: count, ids: () => ids } };
}
const some = (...n: number[]) => Selection.of(n.map(id));
const all = (...but: number[]) => Selection.everything<ItemID>().exclude(but.map(id));

describe("what is said", () => {
  it("says the chosen ones in the order they are seen", () => {
    expect(viewOf({ grid: gridOf(10, some(7, 2, 5)), query })).toEqual({
      selected: { kind: "items", ids: [id(2), id(5), id(7)] },
    });
  });

  it("says everything as the query that shows it, and what was taken out of it", () => {
    expect(viewOf({ grid: gridOf(200, all(3), 10_000), query })).toEqual({
      selected: { kind: "all", query: { ...query, closest: true }, except: [id(3)] },
    });
  });

  it("says most of a list by what is not selected", () => {
    const most = some(...Array.from({ length: 9 }, (_, n) => n));
    expect(viewOf({ grid: gridOf(10, most), query }).selected).toMatchObject({
      kind: "all",
      except: [id(9)],
    });
    // Of a list that is not all here nobody knows the rest.
    expect(viewOf({ grid: gridOf(10, most, 12), query }).selected?.kind).toBe("items");
  });

  it("says ids where no query has the list", () => {
    expect(viewOf({ grid: gridOf(3, all()), query: null }).selected).toEqual({
      kind: "items",
      ids: [id(0), id(1), id(2)],
    });
  });

  it("says a board with what is selected on it, and nothing of the page under it", () => {
    const board = "brd_1" as BoardID;
    const things = new Set(["nod_1" as NodeID]);
    const collection = "col_1" as CollectionID;
    expect(viewOf({ board, things, collection, grid: gridOf(3, all()), query })).toEqual({
      boardId: board,
      selected: { kind: "nodes", ids: ["nod_1"] },
    });
    expect(viewOf({ item: id(1), collection })).toEqual({
      itemId: id(1),
      collectionId: collection,
    });
    expect(viewOf({ grid: gridOf(0, all()), query })).toEqual({});
  });
});

describe("when it is said", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function teller() {
    const sent: { selected?: { kind: string } }[] = [];
    let refuse = false;
    let again = () => {};
    const client = {
      call: (_: string, view: object) => {
        sent.push(view);
        return refuse ? Promise.reject(new Error("closed")) : Promise.resolve({});
      },
      subscribe: () => () => {},
      onReconnect: (h: () => void) => {
        again = h;
        return () => {
          again = () => {};
        };
      },
    } as unknown as CoreClient;
    const front: InFront = { grid: gridOf(10_000, some()), query };
    const made = new ViewTeller(client, () => front);
    return {
      made,
      sent,
      front,
      refuse: (on: boolean) => {
        refuse = on;
      },
      reconnect: () => again(),
    };
  }

  it("says a long drag once, when it has rested", () => {
    const { made, sent, front } = teller();
    vi.advanceTimersByTime(RESTS_FOR + 1);
    expect(sent).toEqual([{}]);
    const chosen: number[] = [];
    for (let step = 0; step < 300; step++) {
      chosen.push(step);
      (front.grid as SelectedIn).selection = some(...chosen);
      made.touch();
      vi.advanceTimersByTime(16);
    }
    // Held still, it is not let go.
    (front.grid as SelectedIn).lasso = {};
    vi.advanceTimersByTime(5 * RESTS_FOR);
    expect(sent).toHaveLength(1);
    (front.grid as SelectedIn).lasso = null;
    vi.advanceTimersByTime(2 * RESTS_FOR);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.selected).toMatchObject({ kind: "items", ids: { length: 300 } });
    // The same again is not said again.
    made.touch();
    vi.advanceTimersByTime(2 * RESTS_FOR);
    expect(sent).toHaveLength(2);
  });

  it("says it again to a core that has not heard it", async () => {
    const { made, sent, reconnect, refuse } = teller();
    refuse(true);
    await vi.advanceTimersByTimeAsync(RESTS_FOR + 1);
    refuse(false);
    made.touch();
    await vi.advanceTimersByTimeAsync(RESTS_FOR + 1);
    expect(sent).toHaveLength(2);
    reconnect();
    await vi.advanceTimersByTimeAsync(RESTS_FOR + 1);
    expect(sent).toHaveLength(3);
    made.stop();
    reconnect();
    await vi.advanceTimersByTimeAsync(RESTS_FOR + 1);
    expect(sent).toHaveLength(3);
  });
});
