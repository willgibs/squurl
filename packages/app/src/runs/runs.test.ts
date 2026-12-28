import type { ItemID, ItemSort, LayoutRow } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { ItemQuery } from "@squurl/data";
import { describe, expect, it } from "vitest";
import { Runs } from "./runs.ts";

const row = (id: string): LayoutRow => [id as ItemID, 100, 50, 0];

/** An Inbox with these rows, newest first, and the runs the core would name, in the order taken. */
function inbox(ids: string, runs: Record<string, string>, sort: ItemSort = "newest") {
  const core = { runs, fails: false, asked: 0 };
  const items = {
    query: { filter: { scope: "unsorted" }, sort },
    all: ids.split(" "),
    complete: true,
    rows: () => items.all.map(row),
    get total() {
      return items.all.length;
    },
  };
  const client = {
    call: async () => {
      core.asked++;
      if (core.fails) throw new Error("away");
      return {
        runs: Object.entries(core.runs).map(([app, taken]) => ({
          rows: taken.split(" ").map(row),
          ...(app === "-" ? {} : { app }),
        })),
      };
    },
  };
  let changes = 0;
  const apart = new Set<ItemID>();
  const it = new Runs(
    client as unknown as CoreClient,
    items as unknown as ItemQuery,
    apart,
    () => void changes++,
  );
  /** The cards: a stack as its pictures in brackets. */
  const cards = () =>
    it
      .show()
      .rows.map(([id, , , , , , stack]) =>
        stack ? `[${stack.map(([s]) => s).join(" ")}]` : String(id),
      )
      .join(" ");
  return { runs: it, items, core, apart, cards, changes: () => changes };
}

describe("runs in the Inbox", () => {
  it("lie as one stack where the newest of them is, in the order they were taken", async () => {
    const t = inbox("h3 a h2 h1 n2 n1 b", { Harbor: "h1 h2 h3", "-": "n1 n2" });
    expect(t.cards()).toBe("h3 a h2 h1 n2 n1 b");
    await t.runs.read();
    expect(t.cards()).toBe("[h1 h2 h3] a [n1 n2] b");
    expect(t.runs.show().total).toBe(7);
    expect(t.runs.runOf("h2" as ItemID)).toEqual({ app: "Harbor", ids: ["h1", "h2", "h3"] });
    expect(t.runs.runOf("a" as ItemID)).toBeNull();
  });

  it("are single pictures in an order that says where each belongs", async () => {
    const t = inbox("a h1 h2", { Harbor: "h1 h2" }, "name" as ItemSort);
    await t.runs.read();
    expect(t.cards()).toBe("a h1 h2");
  });

  it("lose what has left the rows before the core has said so, down to a card by itself", async () => {
    const t = inbox("h3 a h2 h1", { Harbor: "h1 h2 h3" });
    await t.runs.read();
    t.items.all = ["h3", "a", "h2"];
    expect(t.cards()).toBe("[h2 h3] a");
    t.items.all = ["h3", "a"];
    expect(t.cards()).toBe("h3 a");
  });

  it("stay as they are known where the core does not answer, and say only what is new", async () => {
    const t = inbox("h2 h1", { Harbor: "h1 h2" });
    await t.runs.read();
    await t.runs.read();
    expect(t.changes()).toBe(1);
    t.core.fails = true;
    await t.runs.read();
    expect([t.cards(), t.changes()]).toEqual(["[h1 h2]", 1]);
  });

  it("are asked for once more where one asks while an answer is on its way", async () => {
    const t = inbox("h2 h1", {});
    const first = t.runs.read();
    void t.runs.read();
    void t.runs.read();
    await first;
    await t.runs.reading;
    expect(t.core.asked).toBe(2);
  });

  it("show their inside in place of the Inbox, with what joins them, until nothing is left", async () => {
    const t = inbox("h2 a h1", { Harbor: "h1 h2" });
    await t.runs.read();
    t.runs.opened = t.runs.runOf("h1" as ItemID);
    expect(t.cards()).toBe("h1 h2");
    expect(t.runs.show().total).toBe(2);
    t.items.all = ["h3", "h2", "a", "h1"];
    t.core.runs = { Harbor: "h1 h2 h3" };
    await t.runs.read();
    expect(t.cards()).toBe("h1 h2 h3");
    // Down to one it is of no run any more, and stays until the person leaves.
    t.items.all = ["h3", "a"];
    t.core.runs = {};
    await t.runs.read();
    expect(t.cards()).toBe("h3");
    t.items.all = ["a"];
    expect(t.cards()).toBe("a");
    expect(t.runs.opened).toBeNull();
  });

  it("taken apart stay apart, with the ones that are taken after", async () => {
    const t = inbox("h2 a h1", { Harbor: "h1 h2" });
    await t.runs.read();
    const run = t.runs.runOf("h1" as ItemID);
    if (run) t.runs.takeApart(run);
    expect(t.cards()).toBe("h2 a h1");
    t.items.all = ["h3", "h2", "a", "h1"];
    t.core.runs = { Harbor: "h1 h2 h3" };
    await t.runs.read();
    expect(t.cards()).toBe("h3 h2 a h1");
    t.apart.clear();
    expect(t.cards()).toBe("[h1 h2 h3] a");
  });

  it("are whole on the first page, whichever page their pictures are on", async () => {
    const t = inbox("", { Harbor: "h1 h2 h3" });
    t.items.complete = false;
    await t.runs.read();
    const page = (ids: string, isFirst: boolean) =>
      t.runs
        .page({ rows: ids.split(" ").map(row), total: 5, nextCursor: null }, isFirst)
        .rows.map(([id, , , , , , stack]) => (stack ? stack.map(([s]) => s) : id));
    expect(page("h3 a", true)).toEqual([["h1", "h2", "h3"], "a"]);
    expect(page("h2 b h1", false)).toEqual(["b"]);
  });
});
