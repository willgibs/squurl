import type { ActivityID, BatchID, ClientID } from "@squurl/api/types";
import type { ActivityChange } from "@squurl/data";
import { conditionsFilter, removeLabel } from "@squurl/data";
import { describe, expect, it } from "vitest";
import { changeOfLine } from "./changeOfLine.ts";
import { elsewhere, viewFor } from "./whereabouts.ts";

const change = (over: Partial<ActivityChange> = {}): ActivityChange => ({
  id: "act_1" as ActivityID,
  command: "tags.add",
  at: "2026-11-30T21:28:00Z",
  items: 9,
  ...over,
});
const agent = { clientKind: "agent", clientName: "Claude", clientId: "cli_1" as ClientID } as const;
const clock = { now: new Date() };

describe("a line of Activity as a search", () => {
  it("names its one activity, or every one it was recorded in", () => {
    const one = changeOfLine(change(), agent, "Tagged 9 items");
    expect(one).toMatchObject({ row: "act_1", clientName: "Claude", items: 9, undo: true });
    expect(one && conditionsFilter([one], clock)).toEqual({ activityIds: ["act_1"] });
    const run = ["act_2", "act_1"] as ActivityID[];
    const many = changeOfLine(change({ run }), agent, "Described 90 pictures");
    // One described twice is counted twice: nobody can say that any is gone.
    expect(many?.items).toBe(0);
    expect(many && conditionsFilter([many], clock)).toEqual({ activityIds: run });
    const whole = { batchId: "bat_1" as BatchID, parts: run, items: 250 };
    const moved = changeOfLine(change({ whole }), { ...agent, clientKind: "app" }, "Brought in");
    expect(moved?.clientName).toBeNull();
    expect(moved && conditionsFilter([moved], clock)).toEqual({ batchId: "bat_1" });
  });

  it("is none where the line speaks of no items", () => {
    expect(
      changeOfLine(change({ read: { calls: 1, items: 3 } }), agent, "Read 3 items"),
    ).toBeNull();
    const { items: _, ...without } = change();
    expect(changeOfLine(without, agent, "Created collection Signs")).toBeNull();
  });

  it("has no Undo for what was undone, nor for an undo", () => {
    expect(changeOfLine(change({ undone: "you" }), agent, "Tagged")?.undo).toBe(false);
    expect(changeOfLine(change({ undid: {} }), agent, "Undid")?.undo).toBe(false);
  });

  it("is named whole where its chip is taken away", () => {
    const one = changeOfLine(change(), agent, "Tagged 9 items");
    expect(one && removeLabel(one, "Activity")).toBe("Activity: Tagged 9 items. Remove");
  });
});

describe("where its items are", () => {
  it("shows the library while any is there, else where they all went", () => {
    expect(viewFor({ library: 1, trash: 8, hidden: 0 })).toBe("all");
    expect(viewFor({ library: 0, trash: 2, hidden: 7 })).toBe("trash");
    expect(viewFor({ library: 0, trash: 0, hidden: 3 })).toBe("hidden");
    expect(viewFor({ library: 0, trash: 0, hidden: 0 })).toBe("all");
  });

  it("says those that do not show, and only those", () => {
    const at = { library: 4, trash: 2, hidden: 1 };
    expect(elsewhere(at, "all", 9)).toEqual(["2 in the Trash", "1 hidden", "2 gone"]);
    expect(elsewhere(at, "trash", 7)).toEqual(["4 in the library", "1 hidden"]);
    expect(elsewhere(at, "all", 0)).toEqual(["2 in the Trash", "1 hidden"]);
  });
});
