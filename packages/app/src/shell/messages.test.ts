import { commandTable } from "@squurl/api/commands";
import { ACTIVITY_KEEP_DAYS, TRASH_DAYS_BEFORE_DELETION } from "@squurl/api/limits";
import type { ClientKind, ClientStamp } from "@squurl/api/types";
import { changeWords } from "@squurl/ui";
import { describe, expect, it, vi } from "vitest";
import { failureMessage } from "./addedWords.ts";
import {
  ACTIVITY_KEPT,
  addedAgo,
  agentAgo,
  agentRowWords,
  collectionAdded,
  collectionAddedThese,
} from "./agentDid.ts";
import { byteWords } from "./details.ts";
import { fileWords } from "./factLines.ts";
import * as m from "./messages.ts";
import {
  AGENTS_PAUSED,
  agentIsVerb,
  agentName,
  agentsConnected,
  agentsWorking,
  agentVerb,
  batchChipTip,
  collectionDot,
  daysLeft,
  READ_ALL,
  readingDone,
  readingTitle,
  TRASH_EMPTY_TEXT,
  TRASH_LINE,
  trashedByLine,
} from "./messages.ts";
import { itemsShown, missingFileRow } from "./partWords.ts";
import { CANNOT_PLAY, openFileWords } from "./playWords.ts";
import {
  ACTIVITY_KEPT_LINE,
  aboutVersion,
  detailsText,
  libraryContents,
  licenseName,
  licensesCount,
  licenseText,
  TRASH_KEPT_LINE,
} from "./settingsWords.ts";
import {
  deletedForever,
  deleteForeverText,
  deleteForeverTitle,
  deletingText,
  emptyTrashText,
  notAllDeleted,
} from "./trashWords.ts";

describe("itemsShown", () => {
  it("counts what a collection's page shows, and what a search found of it", () => {
    expect(itemsShown(1)).toBe("1 item");
    expect(itemsShown(5000)).toBe("5,000 items");
    expect(itemsShown(5000, 12)).toBe("12 of 5,000 items");
    expect(itemsShown(1, 0)).toBe("0 of 1 item");
  });
});

describe("failureMessage", () => {
  it("names one file and why", () => {
    expect(failureMessage([{ name: "big.mov", reason: "too_large" }])).toBe(
      "Could not add big.mov: it is larger than 20 MB",
    );
    expect(
      failureMessage([{ name: "x.png", reason: "refused", message: "the image is damaged" }]),
    ).toBe("Could not add x.png: the image is damaged");
  });

  it("says what can be added when something else was given", () => {
    const zip = { name: "Fonts.zip", reason: "unsupported" as const };
    expect(failureMessage([zip])).toBe(
      "Could not add Fonts.zip: only pictures, videos and PDFs can be added",
    );
    expect(failureMessage([zip, { ...zip, name: "Letter.docx" }])).toBe(
      "Could not add 2 files: only pictures, videos and PDFs can be added",
    );
  });

  it("gives the shared reason for several files, and a count per reason otherwise", () => {
    const big = { name: "a.mov", reason: "too_large" as const };
    expect(failureMessage([big, { ...big, name: "b.mov" }])).toBe(
      "Could not add 2 files: they are larger than 20 MB",
    );
    expect(
      failureMessage([big, { ...big, name: "b.mov" }, { name: "c.txt", reason: "unsupported" }]),
    ).toBe("Could not add 3 files (2 too large, 1 not a picture, video or PDF)");
  });
});

describe("the Trash's words", () => {
  const HOUR = 3_600_000;
  const trashedAt = "2026-11-01T09:00:00.000Z";
  // The moment the core deletes it, and a clock that reads `left` before then.
  const due = Date.parse(trashedAt) + TRASH_DAYS_BEFORE_DELETION * 24 * HOUR;
  const at = (left: number) => daysLeft(trashedAt, due - left);

  it("counts the whole days left, rounded up, and less than a day in the last 24 hours", () => {
    expect(at(30 * 24 * HOUR)).toBe("30 days left");
    expect(at(12 * 24 * HOUR)).toBe("12 days left");
    expect(at(25 * HOUR)).toBe("2 days left");
    expect(at(24 * HOUR)).toBe("1 day left");
    expect(at(23 * HOUR)).toBe("Less than a day left");
    expect(at(60_000)).toBe("Less than a day left");
    expect(at(-HOUR)).toBe("Less than a day left");
    expect(daysLeft(undefined, due)).toBeNull();
    expect(daysLeft("not a date", due)).toBeNull();
  });

  it("names the agent or command-line tool that moved an item, and nobody else", () => {
    const by = (clientKind?: ClientKind, clientName?: string) =>
      trashedByLine({ clientId: "cl_1" as ClientStamp["clientId"], clientName, clientKind });
    const shown = (words: string | null) => words?.replace(/[\u2068\u2069]/g, "");
    expect(shown(by("agent", "Claude Desktop"))).toBe("Claude Desktop moved this");
    expect(shown(by("cli", "squurl"))).toBe("squurl moved this");
    // The name it had then, cleaned and isolated as the Agents page shows it.
    expect(by("agent", "Cursor")).toBe("\u2068Cursor\u2069 moved this");
    expect(shown(by("agent", "Bad\u202Ename"))).toBe("Badname moved this");
    expect(shown(by("agent"))).toBe("Unnamed app moved this");
    // The person, the extension and the phone, an unknown kind, and items trashed before 0.16.0.
    expect(by("app", "Squurl")).toBeNull();
    expect(by("extension", "Chrome")).toBeNull();
    expect(by("phone", "Phone")).toBeNull();
    expect(by(undefined, "Claude Desktop")).toBeNull();
    expect(trashedByLine(undefined)).toBeNull();
  });

  it("takes the number of days from the contract", () => {
    const days = String(TRASH_DAYS_BEFORE_DELETION);
    expect(TRASH_LINE).toBe(`Items in the Trash are deleted after ${days} days.`);
    expect(TRASH_EMPTY_TEXT).toBe(`Items you move to the Trash wait here for ${days} days.`);
  });

  it("titles the question by count, or by the one item's title", () => {
    const FSI = String.fromCodePoint(0x2068);
    const PDI = String.fromCodePoint(0x2069);
    expect(deleteForeverTitle(3)).toBe("Delete 3 items forever?");
    expect(deleteForeverTitle(1, "Harbor poster")).toBe(
      `Delete \u201c${FSI}Harbor poster${PDI}\u201d forever?`,
    );
    expect(deleteForeverTitle(1)).toBe("Delete this item forever?");
    expect(deleteForeverTitle(1, "  ")).toBe("Delete this item forever?");
    // A direction override in the title is dropped, and the title is isolated.
    const RLO = String.fromCodePoint(0x202e);
    expect(deleteForeverTitle(1, `gpj.${RLO}harbor`)).toBe(
      `Delete \u201c${FSI}gpj.harbor${PDI}\u201d forever?`,
    );
    // A long title is shortened as the built dialogs shorten a name: 40 characters with "\u2026".
    const long = deleteForeverTitle(1, "a".repeat(300));
    expect(long).toBe(`Delete \u201c${FSI}${"a".repeat(39)}\u2026${PDI}\u201d forever?`);
    expect(deleteForeverTitle(1, "b".repeat(5000))).toBe(
      `Delete \u201c${FSI}${"b".repeat(39)}\u2026${PDI}\u201d forever?`,
    );
  });

  it("keeps a hostile title from breaking or reordering the question", () => {
    const FSI = String.fromCodePoint(0x2068);
    const PDI = String.fromCodePoint(0x2069);
    // Control characters and characters drawn as nothing go; a line break is a space.
    expect(deleteForeverTitle(1, "Har\u0000bor\u0007\n\u200Bpos\u2060ter\u0085")).toBe(
      `Delete \u201c${FSI}Harbor poster${PDI}\u201d forever?`,
    );
    // A title of nothing visible is untitled.
    expect(deleteForeverTitle(1, "\u200B\u2060\u202E\u0007")).toBe("Delete this item forever?");
    // Look-alikes are shown as they are, inside the isolate.
    expect(deleteForeverTitle(1, "\u0440\u0430ypal")).toBe(
      `Delete \u201c${FSI}\u0440\u0430ypal${PDI}\u201d forever?`,
    );
  });

  it("counts what the Empty Trash question and the toast name", () => {
    expect(emptyTrashText(13)).toBe(
      "All 13 items in the Trash will be deleted forever, including any an app moved there.",
    );
    expect(deletedForever(3)).toBe("Deleted 3 items forever");
    expect(deletedForever(1)).toBe("Deleted 1 item forever");
    // Boards are in the Trash too, and Empty Trash takes them.
    expect(emptyTrashText(13, 1)).toMatch(/^All 13 items and 1 board in the Trash will be /);
    expect(emptyTrashText(0, 2)).toMatch(/^All 2 boards in the Trash will be /);
    // Of a single thing the question does not say "all".
    expect(emptyTrashText(1)).toBe("The only item in the Trash will be deleted forever.");
    expect(emptyTrashText(0, 1)).toBe("The only board in the Trash will be deleted forever.");
    expect(deleteForeverText(1)).toMatch(/^It leaves your library, its /);
    expect(deleteForeverText(2)).toMatch(/^They leave your library, their /);
    expect(deletedForever(13, 1)).toBe("Deleted 13 items and 1 board forever");
    expect(deletedForever(0, 2)).toBe("Deleted 2 boards forever");
    // While a long one is under way, the Trash's line counts down.
    expect(deletingText(true, 17_600)).toBe("Emptying the Trash: 17,600 items left.");
    expect(deletingText(false, 1)).toBe("Deleting forever: 1 item left.");
    expect(deletingText(true)).toBe("Emptying the Trash.");
    // One that stopped before its end says what is left, where that is known.
    const left = "Not everything could be deleted: ";
    expect(notAllDeleted({ items: 53, boards: 0 })).toBe(`${left}53 items are still in the Trash`);
    expect(notAllDeleted({ items: 1, boards: 0 })).toBe(`${left}1 item is still in the Trash`);
    expect(notAllDeleted({ items: 0, boards: 1 })).toBe(`${left}1 board is still in the Trash`);
    expect(notAllDeleted({ items: 1, boards: 2 })).toBe(
      `${left}1 item and 2 boards are still in the Trash`,
    );
    expect(notAllDeleted()).toBe(`${left}the rest is still in the Trash`);
  });
});

describe("an agent at work", () => {
  it("has one verb for every command an agent sends", () => {
    const table: [string, string][] = [
      ["items.add", "adding"],
      ["sync.upsert", "adding"],
      ["tags.add", "tagging"],
      ["tags.remove", "tagging"],
      ["tags.rename", "tagging"],
      ["tags.delete", "tagging"],
      ["collections.create", "organizing"],
      ["collections.addItems", "organizing"],
      ["items.hide", "organizing"],
      ["items.trash", "organizing"],
      ["items.restore", "organizing"],
      ["items.update", "organizing"],
      ["boards.create", "arranging"],
      ["boards.applyOps", "arranging"],
      ["boards.arrange", "arranging"],
      ["boards.trash", "arranging"],
      ["boards.list", "searching"],
      ["boards.get", "looking"],
      ["items.query", "searching"],
      ["items.similar", "searching"],
      ["collections.list", "searching"],
      ["tags.list", "searching"],
      ["items.get", "looking"],
      ["items.media", "looking"],
      ["items.sheet", "looking"],
      ["items.imageText", "looking"],
      ["items.partColors", "looking"],
      ["items.subjects", "looking"],
      ["items.cutout", "looking"],
      ["library.info", "working"],
      ["history.undo", "working"],
      ["something.new", "working"],
    ];
    for (const [command, verb] of table)
      expect([command, agentVerb(command)]).toEqual([command, verb]);
  });

  it("has been given a verb for every command in the contract", () => {
    // App-only commands (clients, extension, inbox, app, library) never come from an agent.
    const [add, tag, org, find, look] = ["adding", "tagging", "organizing", "searching", "looking"];
    const board = "arranging";
    const verbs: Record<string, string> = {
      "items.add": add,
      "sync.upsert": add,
      "tags.add": tag,
      "tags.remove": tag,
      "tags.rename": tag,
      "tags.update": tag,
      "tags.delete": tag,
      "collections.create": org,
      "collections.update": org,
      "collections.delete": org,
      "collections.addItems": org,
      "collections.removeItems": org,
      "collections.reorder": org,
      "items.hide": org,
      "items.unhide": org,
      "items.trash": org,
      "items.restore": org,
      "items.deleteForever": org,
      "items.emptyTrash": org,
      "items.update": org,
      "boards.create": board,
      "boards.update": board,
      "boards.applyOps": board,
      "boards.addItems": board,
      "boards.arrange": board,
      "boards.trash": board,
      "boards.restore": board,
      "boards.list": find,
      "boards.get": look,
      "boards.picture": look,
      "items.query": find,
      "items.matches": find,
      "items.similar": find,
      "collections.list": find,
      "tags.list": find,
      "history.list": find,
      "items.get": look,
      "items.media": look,
      "items.sheet": look,
      "items.imageText": look,
      "items.partColors": look,
      "items.subjects": look,
      "items.cutout": look,
    };
    for (const command of Object.keys(commandTable))
      expect([command, agentVerb(command)]).toEqual([command, verbs[command] ?? "working"]);
    // A command that left the contract leaves the table too.
    for (const command of Object.keys(verbs)) expect(command in commandTable, command).toBe(true);
  });

  it("says who works, who is connected and when, with names isolated and shortened", () => {
    const iso = (s: string) => `\u2068${s}\u2069`;
    expect(agentsWorking([{ name: "Claude Desktop", command: "tags.add" }])).toBe(
      `${iso("Claude Desktop")} is tagging`,
    );
    // The capsule cuts only the name, so it gets the sentence in two parts.
    expect(agentIsVerb({ name: "Claude Desktop", command: "tags.add" })).toEqual([
      iso("Claude Desktop"),
      " is tagging",
    ]);
    expect(
      agentsWorking([
        { name: "Claude Desktop", command: "tags.add" },
        { name: "Cursor", command: "items.query" },
      ]),
    ).toBe("2 apps are working");
    expect(agentsConnected([{ name: "Cursor" }])).toBe(`${iso("Cursor")} is connected`);
    expect(agentsConnected([{ name: "A" }, { name: "B" }])).toBe("2 apps are connected");
    expect(AGENTS_PAUSED).toBe("Agents are paused");
    // Hostile names: controls, a direction override, invisibles; empty; very long.
    const rlo = String.fromCodePoint(0x202e);
    const zw = String.fromCodePoint(0x200b);
    expect(agentName(`Ev${rlo}il\u0007 ${zw}App`)).toBe(iso("Evil App"));
    expect(agentName(`${zw}\u0001`)).toBe(iso("Unnamed app"));
    const long = agentName("A".repeat(300));
    expect(Array.from(long).length).toBeLessThanOrEqual(42);
    expect(agentAgo(0)).toBe("now");
    expect(agentAgo(59_999)).toBe("now");
    expect(agentAgo(60_000)).toBe("1 min ago");
    expect(agentAgo(9 * 60_000 + 5)).toBe("9 min ago");
    expect(ACTIVITY_KEPT).toBe("Kept on this Mac for 30 days");
  });

  it("gives a row the Agents page feed's words for the same activity", () => {
    const change = { command: "collections.addItems", summary: "Added 12 items to “Interiors”" };
    expect(agentRowWords({ command: "collections.addItems" }, change)).toBe(changeWords(change));
    expect(agentRowWords({ command: "collections.addItems" }, change)).toBe(
      "Added 12 items to “Interiors”",
    );
    // Before the history is read: the feed's table, as the feed shows a change without words.
    expect(agentRowWords({ command: "tags.add" })).toBe("Tagged items");
    expect(agentRowWords({ command: "items.query", summary: "Searched" })).toBe("Searched");
    // A read with no sentence has no words, as the feed shows it: never "Changed your library".
    expect(agentRowWords({ command: "items.query", read: true })).toBe("");
    expect(agentRowWords({ command: "items.query", read: true, summary: "Searched" })).toBe(
      "Searched",
    );
    expect(agentRowWords({ command: "items.query" })).toBe("Changed your library");
    // An empty or hostile sentence is cleaned as the feed cleans it, never a changed library.
    expect(agentRowWords({ command: "items.query", read: true, summary: "" })).toBe("");
    const hostile = { command: "items.query", read: true, summary: "\u202e<b>Read</b>\n\u0000" };
    expect(agentRowWords(hostile)).toBe(changeWords({ ...hostile, read: { calls: 1, items: 0 } }));
    expect(agentRowWords(hostile)).not.toContain("\u202e");
  });
});

describe("the reading note's words", () => {
  it("say the board's lines with the person's digit grouping", () => {
    expect(readingDone(312)).toBe(
      `${(312).toLocaleString("en-US")} done. On this Mac only; nothing is sent anywhere to do it.`,
    );
    expect(READ_ALL).toBe("Squurl has read your pictures");
    // Another locale's grouping: the numbers follow it, nothing is fixed to en-US.
    const german = new Intl.NumberFormat("de-DE");
    const spy = vi.spyOn(Number.prototype, "toLocaleString").mockImplementation(function (
      this: number,
    ) {
      return german.format(this);
    });
    try {
      expect(readingTitle(1240)).toBe("Reading 1.240 pictures");
      expect(readingDone(1240)).toMatch(/^1\.240 done\. /);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("Settings' General and About words", () => {
  it("says what the library holds, the Inbox's count when it is known", () => {
    expect(libraryContents(1284, 38)).toBe("1,284 items, 38 in the Inbox · originals and previews");
    expect(libraryContents(1, 0)).toBe("1 item, 0 in the Inbox · originals and previews");
    expect(libraryContents(0, null)).toBe("0 items · originals and previews");
  });

  it("writes the size as the Inspector writes a file's", () => {
    expect(byteWords(4_200_000_000)).toBe("4.2 GB");
    expect(byteWords(1_843_200_000)).toBe("1.8 GB");
    expect(byteWords(999)).toBe("999 bytes");
  });

  it("keeps the contract's days, typed nowhere else", () => {
    expect(TRASH_KEPT_LINE).toBe(
      `Deleted ${TRASH_DAYS_BEFORE_DELETION} days after they were moved there.`,
    );
    expect(ACTIVITY_KEPT_LINE).toBe(
      `Kept for ${ACTIVITY_KEEP_DAYS} days on the Activity page, for review and undo.`,
    );
  });

  it("gives the version with its build, and without one when the app has none", () => {
    expect(aboutVersion("1.0.0", "214")).toBe(
      "Version \u20681.0.0\u2069 (\u2068214\u2069) · Squurl is free and stays on this Mac",
    );
    expect(aboutVersion("1.0.0")).toBe(
      "Version \u20681.0.0\u2069 · Squurl is free and stays on this Mac",
    );
  });

  it("never lets a version or a build break or reorder the line", () => {
    const line = aboutVersion("1.0\n.0\u202E\u200B\u0007", "2\r\n14\u202Dx");
    for (const c of ["\n", "\r", "\u0007", "\u200B", "\u202D", "\u202E"]) {
      expect(line).not.toContain(c);
    }
    expect(line?.startsWith("Version \u2068")).toBe(true);
    expect(aboutVersion("\u200B\n ")).toBeNull();
    expect(aboutVersion("1.0.0", "\u202E")).toBe(
      "Version \u20681.0.0\u2069 · Squurl is free and stays on this Mac",
    );
    expect(aboutVersion("9".repeat(1024))?.length).toBeLessThan(90);
  });
});

describe("a collection an agent app changed (round 12, board 1, w7 to w9)", () => {
  const iso = (s: string) => `${String.fromCodePoint(0x2068)}${s}${String.fromCodePoint(0x2069)}`;
  it("says how long ago inside a sentence, moving by whole minutes", () => {
    expect(addedAgo(59_999)).toBe("just now");
    expect(addedAgo(60_000)).toBe("1 minute ago");
    expect(addedAgo(119_999)).toBe("1 minute ago");
    expect(addedAgo(2 * 60_000)).toBe("2 minutes ago");
    expect(addedAgo(60 * 60_000)).toBe("1 hour ago");
    expect(addedAgo(3 * 60 * 60_000)).toBe("3 hours ago");
  });
  it("words the line and the dot with the app's name isolated", () => {
    expect(collectionAdded("Claude Desktop", 12, "1 minute ago")).toBe(
      `${iso("Claude Desktop")} added 12 items here 1 minute ago.`,
    );
    expect(collectionAdded("Cursor", 1, "just now")).toBe(
      `${iso("Cursor")} added 1 item here just now.`,
    );
    expect(collectionDot("Cursor", true)).toBe(`${iso("Cursor")} is working here`);
    expect(collectionDot("Cursor", false)).toBe(`Changed by ${iso("Cursor")}`);
  });
  it("words the line and the tooltip of the From chip, with one item and twelve", () => {
    expect(collectionAddedThese("Claude Desktop", 12, "1 minute ago")).toBe(
      `${iso("Claude Desktop")} added these 12 items 1 minute ago.`,
    );
    expect(collectionAddedThese("Claude Desktop", 1, "1 minute ago")).toBe(
      `${iso("Claude Desktop")} added this item 1 minute ago.`,
    );
    const at = Date.UTC(2026, 11, 14, 14, 20);
    expect(batchChipTip("Claude Desktop", 12, at, "UTC", "en-US").replace(/\s/g, " ")).toBe(
      `The 12 items ${iso("Claude Desktop")} added at 2:20 PM`,
    );
    expect(batchChipTip("Claude Desktop", 1, at, "UTC", "en-US").replace(/\s/g, " ")).toBe(
      `The item ${iso("Claude Desktop")} added at 2:20 PM`,
    );
    const bad = `${String.fromCodePoint(0x202e)}Cl\u0007aude ${"x".repeat(5000)}`;
    expect(batchChipTip(bad, 3, at, "UTC", "en-US").length).toBeLessThan(400);
    expect(batchChipTip(bad, 3, at, "UTC", "en-US")).not.toContain(String.fromCodePoint(0x202e));
  });
  it("keeps a hostile app name from breaking or reordering the line and the dot's name", () => {
    const rlo = String.fromCodePoint(0x202e);
    const bad = `${rlo}Cl\u0007aude\u200b ${"x".repeat(5000)}`;
    for (const text of [
      collectionAdded(bad, 3, "just now"),
      collectionDot(bad, true),
      collectionDot(bad, false),
    ]) {
      // One isolate around the name, nothing that can break a line or override a direction.
      expect([...text].some((ch) => /\p{Cc}|[\u202a-\u202e\u200b]/u.test(ch))).toBe(false);
      expect(text.length).toBeLessThan(200);
    }
    expect(collectionAdded(bad, 3, "just now")).toMatch(/ added 3 items here just now\.$/);
    // A look-alike stays as it is (the Agents page shortens, it does not judge letters).
    expect(collectionDot("Сlaude", false)).toBe(`Changed by ${iso("Сlaude")}`);
    expect(collectionAdded("", 2, "1 minute ago")).toBe(
      `${iso("Unnamed app")} added 2 items here 1 minute ago.`,
    );
  });
});

describe("Copy Details", () => {
  const full = {
    app: { version: "1.0.0", build: "214" },
    macOS: "26.7",
    library: { apiVersion: "1.0.0", itemCount: 1284, collectionCount: 12, tagCount: 40 },
    storage: { bytes: 4_200_000_000 },
  };
  it("a full set of facts, one per line, in order", () => {
    expect(detailsText(full)).toBe(
      [
        "Squurl 1.0.0 (214)",
        "macOS 26.7",
        "Core API 1.0.0",
        `Items: ${(1284).toLocaleString("en-US")}`,
        "Collections: 12",
        "Tags: 40",
        "Library size: 4.2 GB",
      ].join("\n"),
    );
  });
  it("leaves out the build, the macOS line, the size and the library when unknown", () => {
    expect(detailsText({ ...full, app: { version: "1.0.0" } }).split("\n")[0]).toBe("Squurl 1.0.0");
    expect(detailsText({ ...full, macOS: undefined })).not.toContain("macOS");
    expect(detailsText({ ...full, storage: { bytes: undefined } })).not.toContain("Library size");
    expect(detailsText({ ...full, storage: null })).not.toContain("Library size");
    expect(detailsText({ ...full, library: null })).toBe(
      "Squurl 1.0.0 (214)\nmacOS 26.7\nLibrary size: 4.2 GB",
    );
    expect(detailsText({ app: null, library: undefined, storage: undefined })).toBe("");
  });
  it("holds no path, name or id even when what About read carries them", () => {
    const read = {
      ...full,
      app: { version: "1.0.0", build: "214", name: "Squurl", path: "/Users/x/App" },
      library: {
        ...full.library,
        name: "Will's inspiration",
        id: "lib_01JEZ00000000000000000000A",
        caller: { name: "Claude Desktop" },
      },
      storage: { bytes: 5, displayPath: "~/Pictures/Squurl" },
    };
    const text = detailsText(read);
    for (const secret of ["Will", "lib_", "Claude", "/Users", "~/Pictures", "Pictures"]) {
      expect(text).not.toContain(secret);
    }
    expect(text.split("\n")).toHaveLength(7);
  });
  it("cleans hostile versions", () => {
    const text = detailsText({ ...full, macOS: "26.7\u202Etxt\nExtra line" });
    expect(text.split("\n")).toHaveLength(7);
    expect(text).not.toContain("\u202E");
  });
});

describe("open-source licenses", () => {
  it("names the three ids as the board does, and any other as it is", () => {
    expect(licenseName("MIT")).toBe("MIT License");
    expect(licenseName("Apache-2.0")).toBe("Apache License 2.0");
    expect(licenseName("ISC")).toBe("ISC License");
    expect(licenseName("BSD-3-Clause")).toBe("BSD-3-Clause");
    expect(licenseName("toString")).toBe("toString");
  });
  it("counts libraries", () => {
    const tail = " The list is made from the app’s own build.";
    expect(licensesCount(38)).toBe(`38 libraries.${tail}`);
    expect(licensesCount(1)).toBe(`1 library.${tail}`);
    expect(licensesCount(0)).toBe(`0 libraries.${tail}`);
  });
  it("keeps a text's lines and drops controls and direction overrides", () => {
    expect(licenseText("a\r\nb\tc\u0007\u202Ed\u2066e")).toBe("a\nb\tcde");
    expect(licenseText("<script>x</script> &amp; \u061Cf\u200Fg")).toBe(
      "<script>x</script> &amp; fg",
    );
  });
});

describe("a video that cannot be played", () => {
  it("says one sentence, with the curly apostrophe", () => {
    expect(CANNOT_PLAY).toBe("This video cannot be played here.");
  });
  it("names the default app once the host answers, as the card's menu does", () => {
    expect(openFileWords(true, "QuickTime Player")).toBe("Open in QuickTime Player");
  });
  it("reads Open in default app until the host answers, or when it has no name", () => {
    expect(openFileWords(true, undefined)).toBe("Open in Default App");
    expect(openFileWords(true, null)).toBe("Open in Default App");
    expect(openFileWords(true, false)).toBeNull();
    expect(openFileWords(true, " \u200b ")).toBe("Open in Default App");
  });
  it("has no button when the host cannot open a file", () => {
    expect(openFileWords(false, "QuickTime Player")).toBeNull();
  });
  it("keeps a long name whole and takes out direction overrides", () => {
    const long = "A".repeat(60);
    expect(openFileWords(true, long)).toBe(`Open in ${long}`);
    expect(openFileWords(true, "Viewer\u202Egpj.exe")).toBe("Open in Viewergpj.exe");
  });
  it("shows a hostile name as plain words of bounded length", () => {
    expect(openFileWords(true, "Quick\u0000Time\u0007\n Player\u200b\u2066")).toBe(
      "Open in QuickTime Player",
    );
    expect(openFileWords(true, "<b>App</b>")).toBe("Open in <b>App</b>");
    const words = openFileWords(true, "B".repeat(200)) ?? "";
    expect(words.length).toBeLessThanOrEqual("Open in ".length + 120);
    expect(words.endsWith("\u2026")).toBe(true);
  });
});

describe("a missing file (lane MF1)", () => {
  it("says one save and several in the brief's words, curly apostrophes and all", () => {
    expect(m.missingWords(1)).toBe("The file for this item is missing.");
    expect(m.missingWords(2)).toBe("The files for these items are missing.");
    expect(m.missingWords(40)).toBe("The files for these items are missing.");
    expect(m.FILE_MISSING_PANEL).toBe(
      "The file for this item is missing. Add the same file again to put it back.",
    );
    expect(m.FILE_FOUND).toBe("Found. The file for this item is back.");
  });
  it("says Found for one file and for several", () => {
    expect(m.foundWords(1)).toBe("Found. The file for this item is back.");
    expect(m.foundWords(2)).toBe("Found. The files for these items are back.");
  });
  it("names the card and the File row", () => {
    expect(m.missingLabel("Harbor poster")).toBe("Harbor poster, file missing");
    expect(missingFileRow("harbor-poster-final.png")).toBe("harbor-poster-final.png · missing");
  });
  it("cleans and cuts a hostile file name as the built File row does, then says missing", () => {
    const row = (fileName: string) => missingFileRow(fileWords({ fileName }));
    for (const fileName of [
      "a\u0000b\u0007c\nd.png",
      "\u202Egnp.exe\u202C",
      "in\u200Bvis\u2060ible\uFEFF.png",
      "\u0440\u0430ypal.png",
      "x".repeat(255),
      "y".repeat(5000),
    ]) {
      const said = row(fileName);
      expect(said).toBe(`${fileWords({ fileName })} · missing`);
      expect(said.endsWith(" · missing")).toBe(true);
      expect(/[\p{Cc}\u202a-\u202e\u2066-\u2069\u200b]/u.test(said)).toBe(false);
      expect([...said].length).toBeLessThanOrEqual(255 + " · missing".length);
    }
    // No name, no File row (as built): nothing to say "missing" after.
    expect(fileWords({ fileName: "" })).toBe("");
  });
});
