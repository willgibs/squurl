import { describe, expect, it } from "vitest";
import { type ActivitySessionView, changeWords, sessionWhen } from "./ActivityFeed.tsx";
import { lastUsed } from "./AgentsPage.tsx";

/** Friday 13 November 2026, 21:45 UTC. */
const NOW = Date.UTC(2026, 10, 13, 21, 45);
const at = (day: number, h: number, m: number) =>
  new Date(Date.UTC(2026, 10, day, h, m)).toISOString();
const row = (id: string, read = false) => ({
  id,
  command: read ? "items.query" : "items.trash",
  at: at(13, 21, 38),
  ...(read ? { read: { calls: 1, items: 24 } } : {}),
});
const session = (changes: ActivitySessionView["changes"], day = 13): ActivitySessionView => ({
  batchId: "bat_1",
  clientId: "cli_1",
  clientName: "Claude Desktop",
  clientKind: "agent",
  startedAt: at(day, 21, 38),
  changes,
});

describe("a session's header", () => {
  it("counts its changes, never its reads", () => {
    const mixed = session([row("a3", true), row("a2"), row("a1")]);
    expect(sessionWhen(mixed, NOW, "UTC", "en-GB")).toBe("Today, 21:38 · 2 changes");
    expect(sessionWhen(session([row("a1"), row("a0", true)]), NOW, "UTC", "en-GB")).toBe(
      "Today, 21:38 · 1 change",
    );
  });

  it("says read only for a session of reads", () => {
    expect(sessionWhen(session([row("a1", true)], 10), NOW, "UTC", "en-GB")).toBe(
      "Tuesday, 21:38 · read only",
    );
  });
});

describe("times follow the person's locale and hour cycle", () => {
  it("12-hour and 24-hour forms", () => {
    const s = session([row("a1")]);
    expect(sessionWhen(s, NOW, "UTC", "en-US")).toBe("Today, 9:38 PM · 1 change");
    expect(sessionWhen(s, NOW, "UTC", "en-GB")).toBe("Today, 21:38 · 1 change");
    expect(lastUsed(at(13, 9, 5), NOW, "UTC", "en-US")).toBe("9:05 AM");
    expect(lastUsed(at(13, 9, 5), NOW, "UTC", "en-GB")).toBe("9:05");
    expect(lastUsed(at(2, 9, 5), NOW, "UTC", "en-US")).toBe("Nov 2");
    expect(lastUsed(at(2, 9, 5), NOW, "UTC", "en-GB")).toBe("2 Nov");
  });
});

describe("a row's words", () => {
  it("are the core's sentence; the table only for a change without one; a read without one has none", () => {
    expect(
      changeWords({ command: "items.get", summary: "Read 3 items", read: { calls: 1, items: 3 } }),
    ).toBe("Read 3 items");
    expect(changeWords({ command: "tags.add", summary: "Tagged 4 items with type" })).toBe(
      "Tagged 4 items with type",
    );
    expect(changeWords({ command: "tags.add" })).toBe("Tagged items");
    expect(changeWords({ command: "items.query", read: { calls: 1, items: 24 } })).toBe("");
  });
});
