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
      text: "The folders become 14 collections. The files are copied, and stay where they are.",
      leftOut: "Left out: 31 other files and 12 that are only in iCloud.",
      can: true,
    });
  });
  test("as many collections as come of it, which is not the number of folders", () => {
    const found = { images: 900, videos: 0, pdfs: 0, folders: 14, collections: 1016, bytes: 9e9 };
    const words = panelWords(move({ found }));
    expect(words.lead).toBe("900 pictures, 9 GB.");
    expect(words.text).toMatch(/^The folders become 1,016 collections\. /);
    // The same number is said twice, and into one collection only the folders count.
    const same = panelWords(move({ found: { ...found, collections: 14 }, given: 3 }));
    expect(same.lead).toBe("900 pictures in 14 folders, 9 GB.");
    expect(same.text).toMatch(/^The folders become 14 collections\. /);
    expect(panelWords(move({ found }), { name: "Rooms", nested: true }).lead).toBe(
      "900 pictures in 14 folders, 9 GB.",
    );
    const top = { ...found, folders: 1, collections: 1 };
    expect(panelWords(move({ found: top })).text).toMatch(/^The folder becomes a collection\. /);
    // One folder deep inside others that hold nothing themselves.
    const deep = { ...found, folders: 1, collections: 2 };
    expect(panelWords(move({ found: deep }), { name: "Rooms", nested: false }).text).toMatch(
      /^The folders become 2 collections in “Rooms”\. /,
    );
  });
  test("copies that take no room are said where that can matter", () => {
    const found = { images: 900, videos: 0, pdfs: 0, folders: 2, collections: 2, bytes: 90e9 };
    const said = " On this disk the copies take no extra room.";
    const needed = 2.2e9;
    expect(panelWords(move({ found, room: { needed, free: 5e9 } })).text).toContain(said);
    // On another disk all of it has to be free.
    const all = { needed: 92e9, free: 500e9 };
    expect(panelWords(move({ found, room: all })).text).not.toContain(said);
    expect(
      panelWords(move({ found: { ...found, bytes: 1e9 }, room: { needed, free: 5e9 } })).text,
    ).not.toContain(said);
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

describe("an Eagle library", () => {
  const found = {
    images: 8_126,
    videos: 286,
    pdfs: 0,
    folders: 63,
    bytes: 31_000_000_000,
    tagged: 6_940,
    noted: 412,
  };
  const out = { ...nothing, trashed: 0, locked: 0 };
  const noPlace = { stars: 0, comments: 0, smartFolders: 0 };
  const eagle = (over: Partial<Move> = {}) =>
    move({ from: "eagle", names: ["Work"], found, leftOut: out, noPlace, ...over });

  test("says what comes in, what stays out, and what has no place here", () => {
    const words = panelWords(
      eagle({
        leftOut: { ...out, trashed: 120, locked: 85, other: 41 },
        noPlace: { stars: 9, comments: 3, smartFolders: 2 },
      }),
    );
    expect(words).toEqual({
      title: "Bring in the Eagle library “Work”?",
      lead: "8,412 pictures and videos in 63 folders, with their tags and notes, 31 GB.",
      text: "The folders become 63 collections. The files are copied, and your Eagle library stays as it is.",
      leftOut: "Left out: 120 in Eagle’s trash, 85 in locked folders and 41 other files.",
      stays: {
        plain: "Stars, smart folders and comments on parts of a picture stay in Eagle.",
        withStars: "Smart folders and comments on parts of a picture stay in Eagle.",
      },
      stars: "Keep stars as tags, such as “5 stars”",
      can: true,
    });
  });
  test("says nothing of what is not there", () => {
    const words = panelWords(eagle({ found: { ...found, noted: 0 } }));
    expect(words.lead).toBe("8,412 pictures and videos in 63 folders, with their tags, 31 GB.");
    expect(Object.keys(words).sort()).toEqual(["can", "lead", "text", "title"]);
    const none = panelWords(eagle({ found: { ...found, tagged: 0, noted: 0 } }));
    expect(none.lead).toBe("8,412 pictures and videos in 63 folders, 31 GB.");
  });
  test("one of each", () => {
    const one = { images: 1, videos: 0, pdfs: 0, folders: 1, bytes: 900, tagged: 1, noted: 1 };
    const words = panelWords(eagle({ found: one, leftOut: { ...out, trashed: 1, locked: 1 } }));
    expect(words.lead).toBe("1 picture, with its tags and note, 900 bytes.");
    expect(words.text).toMatch(/^The folder becomes a collection\. The file is copied, /);
    expect(words.leftOut).toBe("Left out: 1 in Eagle’s trash and 1 in a locked folder.");
  });
  test("without folders there is a collection with its name, and it goes where it was dropped", () => {
    const loose = eagle({ found: { ...found, folders: 0 } });
    expect(panelWords(loose).text).toMatch(/^They go into a collection called “Work”\. /);
    expect(panelWords(loose, { name: "Rooms", nested: false }).text).toMatch(
      /^They go into a collection called “Work” in “Rooms”\. /,
    );
    expect(panelWords(loose, { name: "Rooms", nested: true }).text).toMatch(
      /^Everything goes into “Rooms”\. /,
    );
    expect(panelWords(eagle(), { name: "Rooms", nested: false }).text).toMatch(
      /^The folders become 63 collections in “Rooms”\. /,
    );
  });
  test("what is against it, and what a person can do", () => {
    const blocked = (over: Partial<Move>) => panelWords(eagle(over));
    const unread = { blocked: "library_unreadable" } as const;
    expect(blocked(unread)).toEqual({
      title: "“Work” could not be read",
      text: "Its list of folders is damaged, or has not finished syncing. Open it in Eagle once, then bring it in again.",
      can: false,
    });
    expect(blocked({ ...unread, leftOut: { ...out, cloud: 1 } }).text).toMatch(/Download Now/);
    const many = blocked({ blocked: "too_many_files" });
    expect(many.another).toBeUndefined();
    expect(many.text).not.toMatch(/folders inside/);
    const nothingIn = { blocked: "nothing_found" } as const;
    expect(blocked(nothingIn).text).toBe("It holds no pictures, videos or PDFs.");
    // An item that cannot be read is no matter of what macOS lets Squurl see.
    expect(blocked({ ...nothingIn, leftOut: { ...out, unreadable: 2, trashed: 3 } })).toEqual({
      title: "Nothing to bring in from “Work”",
      text: "Nothing in it can come in.",
      leftOut: "Left out: 3 in Eagle’s trash and 2 that could not be read.",
      can: false,
    });
    expect(blocked({ ...nothingIn, leftOut: { ...out, cloud: 2 } }).text).toMatch(/Download Now/);
  });
  test("beside others it is named, when it is clear which one it is", () => {
    const beside = (...paths: string[]) => refusedWords("one_library", paths)?.title;
    expect(beside("/a/Work.library/", "/a/Posters")).toBe("Bring in “Work” by itself");
    expect(beside("/a/Work.library", "/a/Home.LIBRARY")).toBe(
      "Bring in one Eagle library at a time",
    );
    expect(beside()).toBe("Bring in one Eagle library at a time");
  });
  test("fewer than were counted is explained, and the line keeps its width", () => {
    const over = { state: "ended", end: "done", progress: counts(8_408, 8_408) } as const;
    const line = lineWords({ is: "ended", move: eagle(over) }, "reading");
    expect(line.title).toBe("8,408 pictures and videos are in your library.");
    expect(line.note).toBe("4 were hidden in Eagle meanwhile. Reading their colors…");
    const on = eagle({ state: "moving", progress: counts(9_998, 5) });
    expect(
      lineWords({ is: "moving", move: { ...on, found: { ...found, images: 9_714 } } }).widest,
    ).toBe("10,000 of 10,000");
    // Folders have no such reason.
    expect(lineWords({ is: "ended", move: { ...eagle(over), from: "folders" } }).note).toBe(
      undefined,
    );
  });
  test("gone, and taken back, in words that are true of a library", () => {
    const gone = eagle({ state: "ended", end: "folder_gone", progress: counts(8_412, 100) });
    expect(lineWords({ is: "ended", move: gone }).title).toBe(
      "“Work” can no longer be read. 100 of 8,412 came in.",
    );
    const back = eagle({ state: "ended", end: "taken_back" });
    expect(lineWords({ is: "taken_back", move: back }).note).toBe(
      "Your Eagle library was not touched.",
    );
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

describe("a collection saved as a file", () => {
  const ring = (over: Partial<Move> = {}) =>
    move({
      from: "collection",
      names: ["Smart ring"],
      found: { images: 26, videos: 0, pdfs: 0, folders: 4, bytes: 48_000_000, links: 3, notes: 1 },
      collection: { items: 30 },
      progress: counts(30, 0),
      ...over,
    });
  test("is opened, added and undone, and is no folder", () => {
    expect(lineWords({ is: "looking", move: ring() }).title).toBe("Opening “Smart ring”");
    const on = lineWords({ is: "moving", move: ring({ progress: counts(30, 12) }) });
    expect(on).toMatchObject({
      title: "Adding “Smart ring”",
      count: "12 of 30",
      said: "Adding “Smart ring”",
    });
    const back = ring({ state: "ended", end: "taken_back" });
    expect(lineWords({ is: "taken_back", move: back })).toMatchObject({
      title: "“Smart ring” is out of your library again.",
      note: "The file was not touched.",
    });
  });
  test("its links and notes are counted with its pictures, and what left the Trash is said", () => {
    const progress = { ...counts(30, 30, 12), restored: 3 };
    const line = lineWords({ is: "ended", move: ring({ state: "ended", end: "done", progress }) });
    expect(line).toMatchObject({
      title: "18 items are in your library.",
      there: "12 were there already",
      note: "3 came back from the Trash.",
    });
    const one = ring({ state: "ended", end: "stopped", progress: counts(30, 1) });
    expect(lineWords({ is: "ended", move: one }).title).toBe("Stopped. 1 item is in your library.");
  });
  test("a file that is gone when it goes on may also be another one", () => {
    const gone = ring({ state: "ended", end: "folder_gone", progress: counts(30, 12) });
    expect(lineWords({ is: "ended", move: gone }).title).toBe(
      "“Smart ring” is no longer there, or is another file by now. 12 of 30 came in.",
    );
  });
});
