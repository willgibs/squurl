import type { WatchedFolder } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { DENIED_LINE, folderLine, LIMIT_TIP, MISSING_LINE, phoneLines } from "./capture.ts";

const NOW = Date.UTC(2026, 11, 8, 9, 14);
const base: WatchedFolder = {
  id: "wf_1" as WatchedFolder["id"],
  path: "/Users/you/Shots",
  displayPath: "~/Shots",
  name: "Shots",
  after: "leave",
  kind: "folder",
  state: "watching",
  added: 0,
  screenshots: false,
  clientId: "cli_1" as WatchedFolder["clientId"],
};
const line = (f: Partial<WatchedFolder>) => folderLine({ ...base, ...f }, NOW, "UTC");

describe("a folder's line", () => {
  it("says when something last arrived and how many were added", () => {
    expect(line({ lastArrivedAt: "2026-12-08T09:12:00.000Z", added: 214 })).toMatch(
      /^Last arrived today at 9:12\sAM · 214 added$/,
    );
    expect(line({ lastArrivedAt: "2026-11-20T16:40:00.000Z", added: 1037 })).toBe(
      "Last arrived Nov 20 · 1,037 added",
    );
  });

  it("before a first arrival says only the part that exists", () => {
    expect(line({})).toBe("");
    expect(line({ added: 3 })).toBe("3 added");
  });

  it("names the screenshot folder", () => {
    expect(line({ screenshots: true })).toBe("Your Mac saves screenshots here");
    expect(
      line({ screenshots: true, lastArrivedAt: "2026-12-08T09:12:00.000Z", added: 12 }),
    ).toMatch(/^Your Mac saves screenshots here · last arrived today at 9:12\sAM · 12 added$/);
  });

  it("a missing or refused folder says so instead", () => {
    expect(line({ state: "missing", added: 4 })).toBe(MISSING_LINE);
    expect(line({ state: "denied", screenshots: true })).toBe(DENIED_LINE);
  });
});

describe("the iPhone's row", () => {
  const phone: WatchedFolder = {
    ...base,
    kind: "phone",
    after: "trash",
    displayPath: "iCloud Drive/Shortcuts/Squurl",
    added: 14,
    lastArrivedAt: new Date(NOW - 2 * 60_000).toISOString(),
  };
  it("is relative up to a day, then as the folders write it", () => {
    expect(phoneLines(phone, NOW, "UTC").title).toBe("Last arrived 2 minutes ago · 14 items");
    const older = { ...phone, lastArrivedAt: "2026-12-04T16:40:00.000Z", added: 1 };
    expect(phoneLines(older, NOW, "UTC").title).toBe("Last arrived Friday · 1 item");
  });

  it("says where each one leaves from, as WF2 names the place", () => {
    expect(phoneLines(phone, NOW).detail).toBe(
      "Each one leaves iCloud Drive › Shortcuts › Squurl once it is added.",
    );
  });
});

it("the dimmed Add Folder's tip is the contract's sentence for a seventeenth folder", () => {
  // packages/data's folders.test.ts holds the mock core to the same sentence.
  expect(LIMIT_TIP).toBe("Squurl can watch at most 16 folders.");
});
