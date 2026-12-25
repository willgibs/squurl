import type { ApiError } from "@squurl/api/types";
import { describe, expect, test } from "vitest";
import { type Outcome, runWords, type Tally, whyNone } from "./words.ts";

const URL = "https://www.ondel.example/glass";
const failed = (details: ApiError["details"], code: ApiError["code"] = "FETCH_FAILED") => ({
  outcome: "failed" as Outcome,
  titled: false,
  error: { code, message: "English for a log", details } as ApiError,
});

describe("why a page brought no picture", () => {
  test.each([
    [{ reason: "unreachable" }, "ondel.example could not be reached."],
    [{ reason: "timed_out" }, "ondel.example took too long to answer."],
    [{ reason: "http_status", status: 404 }, "This page is not there any more."],
    [{ reason: "http_status", status: 410 }, "This page is not there any more."],
    [{ reason: "http_status", status: 403 }, "ondel.example does not show this page to Squurl."],
    [{ reason: "http_status", status: 429 }, "ondel.example asks Squurl to wait. Try again later."],
    [
      { reason: "http_status", status: 503 },
      "ondel.example has a problem just now. Try again later.",
    ],
    [{ reason: "not_media" }, "This page could not be read."],
    [{ reason: "too_many_redirects" }, "This page could not be read."],
    [{ reason: "one from a later version" }, "This page could not be read."],
    [undefined, "This page could not be read."],
  ])("%j", (details, sentence) => {
    expect(whyNone(failed(details), URL)?.sentence).toBe(sentence);
  });

  test("a refused address says whose doing it is", () => {
    const refused = (address?: string) =>
      whyNone(failed({ reason: "blocked_address", ...(address ? { address } : {}) }), URL)
        ?.sentence;
    expect(refused("local")).toBe(
      "This address is on this Mac or its network. Squurl gets pictures only from the web.",
    );
    // The site is on the web, and the person knows it; or it sends on to one that is not.
    expect(refused("private")).toBe(
      "Your network gives this page a private address, and Squurl visits none.",
    );
    expect(refused()).toBe("This link leads to an address that Squurl does not visit.");
  });

  test("a picture that cannot be had is not the page's failing, and a full disk is neither's", () => {
    const unusable = { ...failed({ reason: "http_status", status: 404 }), outcome: "unusable" };
    expect(whyNone(unusable as never, URL)?.sentence).toBe("The page’s picture could not be used.");
    const full = { ...failed({}, "INTERNAL"), outcome: "unusable" };
    expect(whyNone(full as never, URL)?.sentence).toBe("Squurl could not write to your library.");
  });

  test("a reason fits its column in the list, which cuts what is longer", () => {
    const all = [
      ...["unreachable", "timed_out", "not_media"].map((reason) => failed({ reason })),
      ...["local", "private", "other"].map((address) =>
        failed({ reason: "blocked_address", address }),
      ),
      ...[403, 404, 429, 500].map((status) => failed({ reason: "http_status", status })),
      { ...failed({}), outcome: "unusable" as Outcome },
      { ...failed({}, "INTERNAL"), outcome: "unusable" as Outcome },
    ].map((v) => whyNone(v, URL)?.short ?? "");
    expect(all.filter((short) => short.length === 0 || short.length > 18)).toEqual([]);
  });

  test("nothing is said where nothing went wrong", () => {
    for (const outcome of ["added", "kept", "stopped"] as const)
      expect(whyNone({ outcome, titled: false }, URL)).toBeNull();
  });

  test("a site's name is cleaned and cut", () => {
    const long = `https://${"a".repeat(60)}.example/`;
    const said = whyNone(failed({ reason: "unreachable" }), long)?.sentence ?? "";
    expect(said.length).toBeLessThan(70);
    expect(said).toMatch(/\.example could not be reached\.$/);
  });
});

describe("the line at the window's foot", () => {
  const tally = (over: Partial<Tally>): Tally => ({
    total: 40,
    done: 40,
    pictures: 0,
    titles: 0,
    none: 0,
    failed: 0,
    stopped: false,
    going: false,
    ...over,
  });
  /** What it says and offers, as a person reads it. */
  const line = (over: Partial<Tally>) => {
    const w = runWords(tally(over));
    if (!w) return null;
    const words = [w.title, w.count, w.there, w.failed, w.note].filter(Boolean).join(" | ");
    return `${words} [${w.acts.join(" ")}]${w.passing ? " passes" : ""}`;
  };

  test("while it goes it counts what is through, and its width does not change", () => {
    expect(line({ going: true, done: 12 })).toBe("Getting pictures | 12 of 40 [stop]");
    expect(runWords(tally({ going: true, done: 12 }))?.widest).toBe("40 of 40");
    expect(line({ going: true, done: 0, total: 1 })).toBe("Getting its picture [stop]");
  });

  test("at its end it says what came, and what did not by its number", () => {
    expect(line({ pictures: 31, titles: 8, none: 6, failed: 3 })).toBe(
      "Got 31 pictures. | 6 pages offer none | 3 could not be read [undo close]",
    );
    expect(line({ pictures: 40 })).toBe("Got 40 pictures. [undo close] passes");
    expect(line({ pictures: 1, none: 1, total: 2 })).toBe(
      "Got 1 picture. | 1 page offers none [undo close]",
    );
    expect(line({ none: 38, failed: 2 })).toBe(
      "Got no picture. | 38 pages offer none | 2 could not be read [close]",
    );
    expect(line({ titles: 2, none: 40 })).toBe(
      "Got no picture, only 2 titles. | 40 pages offer none [undo close]",
    );
    expect(line({})).toBe("They have their pictures. [close] passes");
  });

  test("stopped, it keeps what came", () => {
    expect(line({ stopped: true, done: 12, pictures: 12 })).toBe(
      "Stopped. Got 12 pictures. [undo close] passes",
    );
    expect(line({ stopped: true, done: 0 })).toBe(
      "Stopped before any picture came. [close] passes",
    );
    expect(line({ stopped: true, done: 0, total: 1 })).toBeNull();
  });

  test("one link gets a sentence of its own", () => {
    expect(line({ total: 1, pictures: 1, titles: 1 })).toBe(
      "Got the picture and a title. [undo close] passes",
    );
    expect(line({ total: 1, none: 1, why: "This page offers no picture." })).toBe(
      "This page offers no picture. [close] passes",
    );
    expect(line({ total: 1, none: 1, titles: 1, why: "This page offers no picture." })).toBe(
      "This page offers no picture. | Squurl took its title. [undo close] passes",
    );
    expect(line({ total: 1, failed: 1, why: "ondel.example could not be reached." })).toBe(
      "ondel.example could not be reached. [close]",
    );
  });

  test("numbers have their commas, and are not read aloud on their way", () => {
    const w = runWords(tally({ going: true, total: 1200, done: 1100 }));
    expect(w?.count).toBe("1,100 of 1,200");
    expect(w?.said).toBe("Getting 1,200 pictures");
  });
});
