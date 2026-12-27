import type { LibraryPlace, PlaceAboutResult } from "@squurl/api/types";
import { expect, test } from "vitest";
import { anotherWords } from "./another.ts";

const plain = (text: string) => text.replaceAll(/[\u2068\u2069]/g, "").replaceAll("\u202f", " ");
const own = { name: "Macintosh HD", own: true };
const t7 = { name: "T7", own: false };
const now = Date.parse("2026-12-20T15:00:00.000Z");
const open: LibraryPlace = {
  state: "open",
  displayPath: "~/Pictures/Squurl/Main.squurllibrary",
  disk: own,
};
const studio: PlaceAboutResult = {
  displayPath: "/Volumes/T7/Work/Studio.squurllibrary",
  disk: t7,
  changedAt: "2026-10-03T09:30:00.000Z",
  copy: false,
  currentChangedAt: "2026-12-12T18:00:00.000Z",
  currentRemembered: true,
};
const words = (about: Partial<PlaceAboutResult> = {}, place: Partial<LibraryPlace> = {}) => {
  const said = anotherWords({ ...studio, ...about }, { ...open, ...place }, now, "UTC", "en-US");
  return {
    ...said,
    title: plain(said.title),
    text: plain(said.text),
    two: said.two.map((one) => [one.name, one.when && plain(one.when), plain(one.where)]),
  };
};

test("another library: where it is, its date, and that there is a way back", () => {
  expect(words()).toEqual({
    title: "Open “Studio”?",
    two: [],
    text: "It is in the folder “Work” on T7, last changed on October 3. “Main”, which is open now, stays where it is, and Settings › General leads back to it.",
    isOlder: true,
  });
  // No way back is promised where there will be none.
  expect(words({ currentRemembered: false }).text).toBe(
    "It is in the folder “Work” on T7, last changed on October 3.",
  );
  const { changedAt: _, ...undated } = studio;
  expect(anotherWords(undated, open, now, "UTC", "en-US")).toMatchObject({ isOlder: false });
});

test("a copy stands beside the library it is a copy of", () => {
  const copy = { copy: true, displayPath: "/Volumes/T7/Main.squurllibrary" };
  expect(words(copy)).toEqual({
    title: "Open this copy of your library?",
    two: [
      ["This copy", "Last changed on October 3", "On T7"],
      ["Your library", "Last changed on December 12", "In the folder “Squurl” on this Mac"],
    ],
    text: "Your library stays where it is, and Settings › General leads back to it.",
    isOlder: true,
  });
  // Two dates of one day are told apart by their time, today and on any other day.
  const today = {
    changedAt: "2026-12-20T09:05:00.000Z",
    currentChangedAt: "2026-12-20T14:40:00.000Z",
  };
  expect(words({ ...copy, ...today }).two.map(([, when]) => when)).toEqual([
    "Last changed today at 9:05 AM",
    "Last changed today at 2:40 PM",
  ]);
  const once = {
    changedAt: "2025-12-01T09:05:00.000Z",
    currentChangedAt: "2025-12-01T08:40:00.000Z",
  };
  expect(words({ ...copy, ...once })).toMatchObject({
    two: [
      ["This copy", "Last changed on December 1, 2025 at 9:05 AM", "On T7"],
      ["Your library", "Last changed on December 1, 2025 at 8:40 AM", expect.any(String)],
    ],
    isOlder: false,
  });
});

test("while the library is missing, nothing is said to be open", () => {
  const lost = {
    state: "not_there",
    found: "nothing",
    displayPath: "/Volumes/T7/Main.squurllibrary",
    disk: t7,
  } as const;
  const { currentChangedAt: _, ...known } = studio;
  const at = (about: Partial<PlaceAboutResult>, place: Partial<LibraryPlace>) => {
    const said = anotherWords({ ...known, ...about }, { ...open, ...place }, now, "UTC", "en-US");
    return [plain(said.title), plain(said.text)];
  };
  // Moved in Finder and opened there: it is the library, and there is nothing to go back to.
  expect(
    at(
      {
        copy: true,
        currentRemembered: false,
        displayPath: "~/Desktop/Main.squurllibrary",
        disk: own,
      },
      lost,
    ),
  ).toEqual([
    "Open your library here?",
    "It is in the folder “Desktop” on this Mac, last changed on October 3.",
  ]);
  expect(at({}, lost)[1]).toContain("The missing one is not forgotten: once it can be opened");
  expect(at({ copy: true }, { ...lost, state: "disk_away" })).toEqual([
    "Open this copy of your library?",
    "It is in the folder “Work” on T7, last changed on October 3. The one on T7 stays as it is: once it can be opened, Settings › General leads back to it.",
  ]);
  expect(at({}, { state: "failed" })[1]).toContain("“Main” stays where it is, and");
});

test("a name of any length and with any letters stays one name", () => {
  const long =
    "Everything for the exhibition in autumn, first and second selection, with all that was left out";
  const { title } = anotherWords(
    { ...studio, displayPath: `/Volumes/T7/${long}\u202Egnp.squurllibrary` },
    open,
    now,
  );
  expect(title).toMatch(/^Open “\u2068Everything for the exhibition.*…\u2069”\?$/);
  expect(title).not.toContain("\u202E");
});
