import type { BackupState } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { backupLine, backupNoteLines } from "./backupWords.ts";

const NOW = Date.parse("2026-12-23T17:00:00Z");
const line = (state?: BackupState, locale = "en-US") => backupLine(state, NOW, "UTC", locale);
const note = (state: BackupState) => backupNoteLines(state, NOW, "UTC", "en-US");
const COPIED =
  "Collections, tags, notes and boards are copied once a day, into the library’s folder. Pictures and other files are not.";
const since = "2026-12-16T09:00:00Z";
const lastAt = "2026-12-15T09:00:00Z";

describe("the Backups row", () => {
  it("says what is copied, and when it last was", () => {
    expect(line({ lastAt: "2026-12-23T09:14:00Z" })).toBe(
      `${COPIED} The last backup was made today at 9:14 AM.`,
    );
    expect(line({ lastAt: "2026-12-23T09:14:00Z" }, "en-GB")).toBe(
      `${COPIED} The last backup was made today at 9:14.`,
    );
    expect(line({ lastAt: "2026-12-21T09:14:00Z" })).toBe(
      `${COPIED} The last backup was made Monday.`,
    );
    expect(line({ lastAt: "2026-12-10T09:14:00Z" })).toBe(
      `${COPIED} The last backup was made Dec 10.`,
    );
    // Not the December that is now.
    expect(line({ lastAt: "2025-12-10T09:14:00Z" })).toBe(
      `${COPIED} The last backup was made Dec 10, 2025.`,
    );
  });

  it("says that there is none yet, and nothing of what the core did not say", () => {
    expect(line({})).toBe(`${COPIED} No backup has been made yet.`);
    expect(line(undefined)).toBe(COPIED);
  });

  it("says why there is no newer one, and that it is tried again", () => {
    expect(line({ lastAt, failing: { since, reason: "no_room", bytesNeeded: 214_000_001 } })).toBe(
      "The last backup was made Dec 15. The library’s disk is too full: the next one needs 215\u00a0MB free. Squurl tries again every hour.",
    );
    expect(line({ lastAt, failing: { since, reason: "no_access" } })).toBe(
      "The last backup was made Dec 15. The library’s “snapshots” folder cannot be written to. To check its permissions, choose Show Package Contents on the library in Finder. Squurl tries again every hour.",
    );
  });
});

describe("the note", () => {
  it("says how old the newest is, and what can be done", () => {
    expect(note({ lastAt })).toBeNull();
    expect(note({ lastAt, failing: { since, reason: "no_room" } })).toEqual([
      "The last backup was made Dec 15.",
      "The library’s disk is too full for another.",
    ]);
    expect(note({ lastAt, failing: { since, reason: "no_access" } })?.[1]).toBe(
      "The library’s “snapshots” folder cannot be written to.",
    );
    expect(note({ lastAt, failing: { since, reason: "failed" } })?.[1]).toBe(
      "Every try since has failed.",
    );
    expect(note({ failing: { since, reason: "failed" } })).toEqual([
      "No backup has been made yet.",
      "Every try so far has failed.",
    ]);
  });
});
