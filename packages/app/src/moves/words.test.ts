import type { Move } from "@squurl/api/types";
import { describe, expect, test } from "vitest";
import { leftOutWords, lineWords, panelWords, refusedWords, savesWords } from "./words.ts";

const counts = (total: number, done: number, there = 0, failed = 0) => ({
  total,
  done,
  added: done - there - failed,
  there,
  failed,
});
const nothing = { other: 0, cloud: 0, cloudFolders: 0, links: 0, packages: 0, unreadable: 0 };
const move = (over: Partial<Move> = {}): Move =>
  ({
    id: "mov_1",
    state: "ready",
    names: ["Inspiration"],
    given: 1,
    found: { images: 2_386, videos: 32, pdfs: 0, folders: 14, bytes: 6_200_000_000 },
    leftOut: nothing,
    progress: counts(2_418, 0),
    batchId: "bat_1",
    ...over,
  }) as Move;

describe("the panel", () => {
  test("says what comes in, what becomes of it and what stays out", () => {
    expect(panelWords(move({ leftOut: { ...nothing, other: 31, cloud: 12 } }))).toEqual({
      title: "Bring in “Inspiration”?",
      lead: "2,418 pictures and videos in 14 folders, 6.2 GB.",
      text: "The folders become collections. The files are copied, and stay where they are.",
      leftOut: "Left out: 31 other files and 12 that are only in iCloud.",
      can: true,
    });
  });
  test("one file in one folder, and into a collection", () => {
    const one = move({
      found: { images: 1, videos: 0, pdfs: 0, folders: 1, bytes: 900 },
      progress: counts(1, 0),
    });
    expect(panelWords(one)).toMatchObject({ lead: "1 picture, 900 bytes." });
    expect(panelWords(one, { name: "Rooms", nested: false }).text).toMatch(
      /^The folder becomes a collection in “Rooms”\. The file is copied, and stays where it is\.$/,
    );
    expect(panelWords(one, { name: "Rooms", nested: true }).text).toMatch(
      /^Everything goes into “Rooms”\./,
    );
  });
  test("two folders by name, more by their number", () => {
    expect(panelWords(move({ names: ["A", "B"], given: 2 })).title).toBe("Bring in “A” and “B”?");
    expect(panelWords(move({ names: ["A", "B", "C"], given: 3 })).title).toBe(
      "Bring in 3 folders?",
    );
  });
  test("a name is text from outside: cut, and cleaned of what turns it round", () => {
    const { title } = panelWords(move({ names: [`\u202Egnp${"x".repeat(200)}`] }));
    expect(title).not.toContain("\u202E");
    expect(title.length).toBeLessThan(65);
    const long = "Client work, archived references and everything from the studio move";
    expect(panelWords(move({ names: [long] })).title).toBe(
      "Bring in “Client work, archived references and…”?",
    );
  });
  test("says what it follows while another comes in, or goes", () => {
    const other: Partial<Move> = { names: ["Type"], state: "moving" };
    expect(panelWords(move(), undefined, move(other)).waits).toBe(
      "“Type” is still coming in. This follows.",
    );
    expect(panelWords(move(), undefined, move({ ...other, state: "taking_back" })).waits).toBe(
      "“Type” is being undone. This follows.",
    );
  });
  test("each reason against it has a sentence and no Bring In", () => {
    const none = { images: 0, videos: 0, pdfs: 0, folders: 0, bytes: 0 };
    const blocked = (over: Partial<Move>) => panelWords(move({ found: none, ...over }));
    expect(blocked({ blocked: "nothing_found", leftOut: { ...nothing, other: 9 } }).text).toBe(
      "It holds no pictures, videos or PDFs.",
    );
    expect(blocked({ blocked: "nothing_found", leftOut: { ...nothing, cloud: 9 } }).text).toMatch(
      /only in iCloud\. Choose Download Now/,
    );
    expect(
      blocked({ blocked: "nothing_found", leftOut: { ...nothing, unreadable: 1 } }).text,
    ).toMatch(/^macOS did not let Squurl look inside/);
    expect(
      blocked({ blocked: "no_room", room: { needed: 8_200_000_000, free: 3_100_000_000 } }).text,
    ).toBe("This needs 8.2 GB on the library’s disk, and 3.1 GB is free.");
    expect(blocked({ blocked: "too_many_files" })).toMatchObject({ can: false, another: true });
    for (const reason of ["home_folder", "disk_root", "inside_library"])
      expect(refusedWords(reason)?.can, reason).toBe(false);
    expect(refusedWords("not_a_folder")).toBeNull();
  });
  test("one of a kind is said in the singular", () => {
    expect(
      leftOutWords({ other: 1, cloud: 1, cloudFolders: 1, links: 1, packages: 1, unreadable: 1 }),
    ).toBe(
      "Left out: 1 other file, 1 that is only in iCloud, 1 folder that is only in iCloud, 1 app or photo library, 1 link and 1 that could not be read.",
    );
    expect(leftOutWords(nothing)).toBe("");
    expect(savesWords(1, { ...move().found })).toBe("1 file");
  });
});

describe("the line", () => {
  const ended = (over: Partial<Move> = {}) =>
    move({ state: "ended", end: "done", progress: counts(2_418, 2_418), ...over });
  test("what is read aloud has no number that changes", () => {
    const at = (done: number) =>
      lineWords({ is: "moving", move: move({ state: "moving", progress: counts(2_418, done) }) });
    expect(at(1_204)).toMatchObject({ count: "1,204 of 2,418", widest: "2,418 of 2,418" });
    expect(at(1_204).said).toBe(at(9).said);
    expect(at(9).acts).toEqual(["stop"]);
  });
  test("the end names two groups only when there are some", () => {
    expect(lineWords({ is: "ended", move: ended() }, "reading")).toMatchObject({
      title: "2,418 pictures and videos are in your library.",
      note: "Reading their colors…",
      acts: ["undo", "close"],
      passing: true,
    });
    const mixed = lineWords(
      { is: "ended", move: ended({ progress: counts(2_418, 2_418, 31, 2) }) },
      "ready",
    );
    expect(mixed).toMatchObject({
      there: "31 were there already",
      failed: "2 could not be read",
      acts: ["byColor", "undo", "close"],
    });
    expect(mixed.said).toBe(
      "2,385 pictures and videos are in your library. 31 were there already. 2 could not be read.",
    );
  });
  test("what went wrong stays until it was read", () => {
    for (const end of ["no_room", "folder_gone", "failed"] as const)
      expect(lineWords({ is: "ended", move: ended({ end }) }).passing, end).toBe(false);
    expect(lineWords({ is: "cut_short", move: move({ state: "cut_short" }) })).toMatchObject({
      acts: ["goOn", "undo", "close"],
      passing: false,
    });
  });
  test("nothing came in: there is nothing to undo", () => {
    const none = ended({ end: "stopped", progress: counts(2_418, 0) });
    expect(lineWords({ is: "ended", move: none }).acts).toEqual(["close"]);
  });
  test("being undone cannot be stopped, and the end says that the folder itself is as it was", () => {
    const back = { total: 2_418, done: 1_204, stayed: 3 };
    const going = lineWords({ is: "taking_back", move: ended({ state: "taking_back", back }) });
    expect(going).toMatchObject({
      title: "Undoing “Inspiration”",
      count: "1,204 of 2,418",
      acts: [],
    });
    expect(lineWords({ is: "taken_back", move: ended({ end: "taken_back", back }) })).toMatchObject(
      {
        title: "“Inspiration” is out of your library again.",
        note: "3 were changed meanwhile and stay. Your own folder was not touched.",
      },
    );
  });
  test("all were there already: the line says where they are now", () => {
    const there = (n: number, over: Partial<Move> = {}) =>
      lineWords({
        is: "ended",
        move: ended({
          names: ["Lamps"],
          found: { images: n, videos: 0, pdfs: 0, folders: 1, bytes: 1 },
          progress: counts(n, n, n),
          ...over,
        }),
      });
    expect(there(86)).toMatchObject({
      title: "All 86 were in your library already.",
      note: "They are in “Lamps” now.",
      acts: ["undo", "close"],
    });
    expect(there(1).note).toBe("It is in “Lamps” now.");
    expect(there(86, { names: ["A", "B"], given: 2 }).note).toBe(
      "They are in their collections now.",
    );
  });
  test("a refused undo names what stands in the way", () => {
    const because = { kind: "item", id: "itm_1", name: "Teal chair" } as const;
    expect(lineWords({ is: "stays", move: ended(), because })).toMatchObject({
      title: "“Inspiration” stays: “Teal chair” was changed since.",
      acts: ["show", "close"],
    });
    expect(lineWords({ is: "stays", move: ended(), because: null }).acts).toEqual(["close"]);
  });
  test("an undo that could not go on says how far it came, and goes on", () => {
    const back = { total: 2_418, done: 1_200, stayed: 0 };
    expect(lineWords({ is: "partly_back", move: ended({ end: "failed", back }) })).toMatchObject({
      title: "Undoing “Inspiration” stopped at 1,200 of 2,418.",
      note: "Squurl could not write to your library. The rest goes when you open Squurl again.",
      acts: ["goOn", "close"],
      passing: false,
    });
  });
});
