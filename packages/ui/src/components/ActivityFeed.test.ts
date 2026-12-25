import { describe, expect, it, vi } from "vitest";
import { type ActivitySessionView, sessionWhen, undidWords, undoneWords } from "./ActivityFeed.tsx";
import { broughtInWords, changeWords } from "./activityWords.ts";
import { lastUsed, timeOfDay } from "./when.ts";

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

  it("adds its app's pairing date while another app's name reads the same (board R13-2 A)", () => {
    const twin = { ...session([row("a2"), row("a1")]), pairedAt: at(12, 9, 0) };
    expect(sessionWhen(twin, NOW, "UTC", "en-US")).toBe(
      "Today, 9:38 PM · 2 changes · paired Nov 12",
    );
    expect(sessionWhen(twin, NOW, "UTC", "en-GB")).toBe("Today, 21:38 · 2 changes · paired 12 Nov");
    expect(sessionWhen(session([row("a1")]), NOW, "UTC", "en-US")).toBe(
      "Today, 9:38 PM · 1 change",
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

describe("folders that were brought in", () => {
  it("are named, one or two of them, and more by their number", () => {
    const words = (names: string[], given = names.length, from?: "eagle") =>
      broughtInWords(1240, { names, given, from });
    expect(words(["Inspiration"])).toBe("Brought in “Inspiration”, 1,240 items");
    expect(words(["Posters", "Type"])).toBe("Brought in “Posters” and “Type”, 1,240 items");
    expect(words(["Posters", "Type"], 4)).toBe("Brought in “Posters” and 3 more, 1,240 items");
    expect(words(["Work"], 1, "eagle")).toBe("Brought in the Eagle library “Work”, 1,240 items");
    expect(broughtInWords(1, { names: ["\u202EgnP"], given: 1 })).toBe("Brought in “gnP”, 1 item");
  });

  it("have no number of changes in their head: they are all there is", () => {
    const moved = { ...row("a1"), command: "moves.start", whole: { items: 1240 } };
    expect(sessionWhen(session([moved]), NOW, "UTC", "en-GB")).toBe("Today, 21:38");
    const twin = { ...session([moved]), pairedAt: at(12, 9, 0) };
    expect(sessionWhen(twin, NOW, "UTC", "en-GB")).toBe("Today, 21:38 · paired 12 Nov");
  });
});

describe("an undo in the feed (board R13-2 A)", () => {
  it("an app's undo quotes the change it reversed, its command's words, or none", () => {
    expect(undidWords({ command: "items.trash", summary: "Moved 2 items to the Trash" })).toBe(
      "Undid “Moved 2 items to the Trash”",
    );
    expect(undidWords({ command: "items.trash" })).toBe("Undid “Moved items to Trash”");
    expect(undidWords({ command: "plugins.unknown" })).toBe("Undid a change");
    expect(undidWords({})).toBe("Undid a change");
    // Cleaned and cut as a summary is: no controls, at most 120 characters.
    expect(undidWords({ summary: "Tagged\u202E 2\nitems" })).toBe("Undid “Tagged 2 items”");
    const long = undidWords({ summary: "x".repeat(500) });
    expect(long.length).toBeLessThanOrEqual("Undid “”".length + 120);
    expect(long.endsWith("…”")).toBe(true);
  });

  it("an undone change says who undid it and when; without a stamp the built words", () => {
    const words = (c: Parameters<typeof undoneWords>[0]) =>
      undoneWords(c, "UTC", "en-US")
        .filter((w) => w !== null)
        .join("");
    const AT = at(13, 21, 50);
    expect(words({ undone: "you", undoneAt: AT })).toBe("Undone by you at 9:50 PM");
    expect(words({ undone: "app", undoneByName: "Cursor", undoneAt: AT })).toBe(
      "Undone by Cursor at 9:50 PM",
    );
    expect(undoneWords({ undone: "app", undoneByName: "Cursor" }, "UTC", "en-US")).toEqual([
      "Undone by ",
      "Cursor",
      "",
    ]);
    expect(words({ undone: "app", undoneByName: "", undoneAt: AT })).toBe(
      "Undone by Unnamed app at 9:50 PM",
    );
    // Written before contract 0.16.0: no stamp and no time.
    expect(words({ undone: "you" })).toBe("Undone by you");
    expect(words({ undone: "app" })).toBe("Undone");
    // A time with no name: the built words alone (the data layer gives none without a stamp).
    expect(words({ undone: "app", undoneAt: AT })).toBe("Undone");
    expect(undoneWords({ undone: "you", undoneAt: AT }, "UTC", "en-GB")[0]).toBe(
      "Undone by you at 21:50",
    );
  });
});

describe("a list of thousands", () => {
  it("makes a time's formatter once a draw, and splits no short text", async () => {
    const formats = vi.spyOn(Intl, "DateTimeFormat");
    const splits = vi.spyOn(Intl, "Segmenter");
    const draw = () => {
      for (let i = 0; i < 1000; i++) {
        timeOfDay(NOW + i, "UTC", "en-US");
        changeWords({ command: "tags.add", summary: `Tagged ${i} items with type` });
      }
    };
    draw();
    expect(formats).toHaveBeenCalledTimes(1);
    // The next draw makes its own, so it follows a time zone changed since.
    await Promise.resolve();
    draw();
    expect(formats).toHaveBeenCalledTimes(2);
    expect(splits).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
