import type { EarlierLibrary, LibraryPlace } from "@squurl/api/types";
import { CoreError } from "@squurl/core-client";
import { expect, test } from "vitest";
import { type LeftAt, startAgain } from "./leftAt.ts";
import { heard, isAway, type PlaceNow, UNKNOWN } from "./usePlace.ts";
import { awayWords, earlierWords, newLibraryText, openWords } from "./words.ts";

const plain = (text: string) => text.replaceAll(/[\u2068\u2069]/g, "");
const own = { name: "Macintosh HD", own: true };
const t7 = { name: "T7", own: false };
const at = (state: LibraryPlace["state"], more: Partial<LibraryPlace> = {}): LibraryPlace => ({
  state,
  displayPath: "/Volumes/T7/Kept/Main.squurllibrary",
  disk: t7,
  ...more,
});

test("the disk is named, and nothing is asked for but the disk", () => {
  const words = awayWords(at("disk_away"));
  expect(plain(words.title)).toBe("Your library is on T7");
  expect(words.text).toContain("opens by itself");
  // A link to a disk nobody has a name for.
  expect(awayWords({ state: "disk_away", displayPath: "~/x" }).title).toBe(
    "Your library’s disk is away",
  );
});

test.each([
  [{}, "It was in the folder “Kept” on T7."],
  [{ displayPath: "/Volumes/T7/Main.squurllibrary" }, "It was on T7."],
  [
    { displayPath: "~/Pictures/Squurl/Main.squurllibrary", disk: own },
    "It was in the folder “Squurl” on this Mac.",
  ],
  [{ displayPath: "~/Main.squurllibrary", disk: own }, "It was on this Mac."],
] as const)("a library that is not where it was: %o", (more, said) => {
  const words = awayWords(at("not_there", { found: "nothing", ...more }));
  expect(words.title).toBe("Your library is not where it was");
  expect(plain(words.text).startsWith(said)).toBe(true);
});

test("another library in its place is said, and that it was left closed", () => {
  const { text } = awayWords(at("not_there", { found: "another_library" }));
  expect(plain(text)).toBe(
    "There is another library in the folder “Kept” on T7, and Squurl left it closed. Choose it if it is yours, or show Squurl where yours is.",
  );
});

test("a disk's name cannot turn a sentence around", () => {
  const { title } = awayWords(at("disk_away", { disk: { name: "\u202eevil\nname", own: false } }));
  expect(title).not.toMatch(/[\u202e\n]/);
  expect(title).toContain("\u2068");
});

test("a new library says what becomes of the other", () => {
  expect(plain(newLibraryText(at("disk_away")))).toContain("The one on T7 stays as it is");
  expect(newLibraryText(at("not_there"))).toContain("The missing one is not forgotten");
});

test("the way back in Settings", () => {
  const earlier: EarlierLibrary = {
    id: "ear_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as EarlierLibrary["id"],
    displayPath: "/Volumes/T7/Kept/Main.squurllibrary",
    disk: t7,
    there: false,
  };
  const said = (more: Partial<EarlierLibrary> = {}) => {
    const { title, detail, forget } = earlierWords({ ...earlier, ...more });
    return [title, detail, forget.title].map(plain);
  };
  expect(said()).toEqual([
    "“Main” on T7",
    "It is not there now. Connect T7, if it is away.",
    "Forget “Main” on T7?",
  ]);
  // Two of the same name on the same disk are told apart by their folder.
  expect(said({ there: true })[1]).toBe("It is in the folder “Kept”, and can be opened again.");
  const mine = { displayPath: "~/Pictures/Squurl/Main 2.squurllibrary", disk: own };
  expect(said(mine).slice(0, 2)).toEqual([
    "“Main 2” on this Mac",
    "It is not in the folder “Squurl” now.",
  ]);
  expect(said({ displayPath: "~/M" })[0]).toBe("“M” on T7");
  const twin = { ...earlier, displayPath: "/Volumes/T7/Old/Main.squurllibrary" };
  expect(openWords([earlier, twin]).map((one) => plain(one.label))).toEqual([
    "Open “Main” on T7, in “Kept”",
    "Open “Main” on T7, in “Old”",
  ]);
  expect(openWords([earlier]).map((one) => plain(one.label))).toEqual(["Open “Main” on T7"]);
});

test("the window begins again when a library went or came, and only then", () => {
  let now: PlaceNow = UNKNOWN;
  const turns = (["open", "open", "disk_away", "not_there", "opening", "open"] as const).map(
    (state) => {
      now = heard(now, { place: at(state), earlier: [] });
      return now.turn;
    },
  );
  expect(turns).toEqual([0, 0, 1, 1, 1, 2]);
  // The one that went and the one that came were both missed: another is open all the same.
  const missed = heard(now, { place: at("open", { displayPath: "~/New" }), earlier: [] });
  expect(missed.turn).toBe(3);
  // Away from the start: the window is there already, and only says so.
  expect(heard(UNKNOWN, { place: at("disk_away"), earlier: [] }).turn).toBe(0);
});

test("it was closed only when it was open until then, and else did not open", () => {
  const after = (...states: LibraryPlace["state"][]) =>
    states.reduce((now, state) => heard(now, { place: at(state), earlier: [] }), UNKNOWN).wasOpen;
  expect(after("open", "failed")).toBe(true);
  expect(after("open", "failed", "failed")).toBe(true);
  // As the app tells it.
  expect(after("open", "opening", "failed")).toBe(true);
  expect(after("opening", "failed")).toBe(false);
  // It went with its disk and does not open now that this is back.
  expect(after("open", "disk_away", "opening", "failed")).toBe(false);
  expect(after("open", "failed", "opening", "open")).toBe(false);
});

test("the same library is found where it was left, also on a disk with another name", () => {
  const left: LeftAt = {
    libraryId: "lib_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as LeftAt["libraryId"],
    displayPath: "/Volumes/T7/Kept/Main.squurllibrary",
    start: { view: "inbox", scrollTop: 400 },
  };
  const at = (state: LibraryPlace["state"], displayPath: string) => ({
    place: { state, displayPath },
    earlier: [],
  });
  expect(startAgain(left, at("open", left.displayPath))).toBe(left);
  expect(startAgain(left, at("open", "/Volumes/T7 1/Kept/Main.squurllibrary"))).toBe(left);
  // While it is away, elsewhere, or not known.
  expect(startAgain(left, at("disk_away", left.displayPath))).toBeNull();
  expect(startAgain(left, at("open", "~/Pictures/Squurl/Main.squurllibrary"))).toBeNull();
  expect(startAgain(left, null)).toBeNull();
  expect(startAgain(null, at("open", left.displayPath))).toBeNull();
});

test("only a library that is away is not told as a failure", () => {
  const locked = (reason?: string) =>
    new CoreError({
      code: "LIBRARY_LOCKED",
      message: "x",
      ...(reason ? { details: { reason } } : {}),
    });
  for (const reason of ["disk_away", "not_there", "moving"])
    expect(isAway(locked(reason))).toBe(true);
  expect(isAway(locked())).toBe(false);
  expect(isAway(new CoreError({ code: "INTERNAL", message: "x" }))).toBe(false);
  expect(isAway(null)).toBe(false);
});
