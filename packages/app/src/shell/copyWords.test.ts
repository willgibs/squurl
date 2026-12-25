import { expect, test } from "vitest";
import type { LibraryCopy } from "../host.ts";
import { madeAt, offeredCopy } from "./copyWords.ts";

const NOW = Date.parse("2026-12-25T15:00:00Z");
const ZONE = "America/New_York";
/** Newer tables put a narrow space before AM and PM. */
const plain = (words: string | undefined) => words?.replace(/\u202f/g, " ");
const made = (iso: string, locale = "en-US") => {
  const at = madeAt(iso, NOW, ZONE, locale);
  return at && [plain(at.said), plain(at.shown)];
};

test("today is called today, and a year is said only when it is another", () => {
  expect(made("2026-12-25T14:30:00Z")).toEqual(["today at 9:30 AM", "Today, 9:30 AM"]);
  // The day is that of the person's own time zone.
  expect(made("2026-12-25T04:30:00Z")).toEqual(["Dec 24, 11:30 PM", "Dec 24, 11:30 PM"]);
  expect(made("2026-12-07T14:30:00Z")).toEqual(["Dec 7, 9:30 AM", "Dec 7, 9:30 AM"]);
  expect(made("2025-12-07T14:30:00Z")).toEqual(["Dec 7, 2025, 9:30 AM", "Dec 7, 2025, 9:30 AM"]);
  expect(made("2026-12-07T14:30:00Z", "de-DE")?.[0]).toBe("7. Dez., 9:30");
  expect(made("no time")).toBeNull();
});

const text = (since?: LibraryCopy["since"]) => {
  const copy = { date: "2026-12-07T14:30:00Z", reason: "daily", ...(since ? { since } : {}) };
  return plain(offeredCopy(copy as LibraryCopy, async () => {}, NOW, ZONE, "en-US")?.text);
};

test("one paragraph: the copy, what was added since, and where its files are", () => {
  const folder = "originals/2026/12";
  const lead = "The copy from Dec 7, 9:30 AM can be opened.";
  expect(text()).toBe(lead);
  expect(text({ added: 0, files: 0 })).toBe(`${lead} Nothing was added since.`);
  expect(text({ added: 1, files: 1, folder })).toBe(
    `${lead} 1 item was added since; its file is in the library’s folder, under originals/2026/12.`,
  );
  expect(text({ added: 12, files: 12, folder })).toBe(
    `${lead} 12 items were added since; their files are in the library’s folder, under originals/2026/12.`,
  );
  expect(text({ added: 12, files: 9, folder })).toBe(
    `${lead} 12 items were added since; the files of 9 are in the library’s folder, under originals/2026/12.`,
  );
  expect(text({ added: 2, files: 1, folder })).toBe(
    `${lead} 2 items were added since; the file of 1 is in the library’s folder, under originals/2026/12.`,
  );
  // Links and notes only, and files of several months.
  expect(text({ added: 3, files: 0 })).toBe(`${lead} 3 items were added since.`);
  expect(text({ added: 1234, files: 1200 })).toBe(
    `${lead} 1,234 items were added since; the files of 1,200 are in the library’s folder, under originals.`,
  );
});

test("a copy with no time to read is not offered", () => {
  expect(offeredCopy({ date: "", reason: "daily" }, async () => {})).toBeNull();
});
