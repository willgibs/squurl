import { expect, test } from "vitest";
import type { LibraryCopy } from "../host.ts";
import { copyOfChosen } from "./copyOfChosen.ts";

const copies: LibraryCopy[] = [
  { date: "2026-12-07T14:30:00Z", reason: "daily" },
  { date: "2026-12-06T14:30:00Z", reason: "daily" },
];

test("the newest copy is offered, and opened by its date", async () => {
  const opened: unknown[] = [];
  const copy = await copyOfChosen({
    // The app's own library can be damaged as well: that is another question.
    libraryCopies: async (chosen) => (chosen ? copies : []),
    openLibraryCopy: async (date, chosen) => void opened.push([date, chosen]),
  });
  expect(copy?.when).toBeTruthy();
  await copy?.onOpen();
  expect(opened).toEqual([["2026-12-07T14:30:00Z", true]]);
});

test("nothing is offered without a copy, without an answer, or in a browser", async () => {
  const openLibraryCopy = async () => {};
  expect(await copyOfChosen({ libraryCopies: async () => [], openLibraryCopy })).toBeNull();
  const fails = async () => {
    throw new Error("no");
  };
  expect(await copyOfChosen({ libraryCopies: fails, openLibraryCopy })).toBeNull();
  expect(await copyOfChosen({ libraryCopies: async () => copies })).toBeNull();
  expect(await copyOfChosen({})).toBeNull();
});
