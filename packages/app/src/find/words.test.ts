import type { ItemID } from "@squurl/api/types";
import { ALIKE_WITHIN } from "@squurl/data";
import { describe, expect, it } from "vitest";
import type { LibraryRows } from "../shell/useLibraryRows.ts";
import { foundLine, noPicture } from "./words.ts";

const answer = (o: { got?: number; same?: ItemID | null; nearest?: number | null }) =>
  ({ asked: 50, got: 12, state: "ready", same: null, nearest: 0.2, ...o }) as NonNullable<
    LibraryRows["likeAnswer"]
  >;

describe("what is said of the pictures found like one that is not saved", () => {
  it("they look like it, as far as More Like This would say so", () => {
    const like = "This picture is not saved. These look most like it.";
    expect(foundLine(answer({}), false)).toBe(like);
    expect(foundLine(answer({ nearest: ALIKE_WITHIN }), true)).toBe(like);
  });
  it("past that nothing does, here or in all of the library", () => {
    const far = answer({ nearest: ALIKE_WITHIN + 0.01 });
    expect(foundLine(far, false)).toBe("Nothing looks much like this picture. These come closest.");
    expect(foundLine(far, true)).toBe(
      "Nothing here looks much like this picture. These come closest.",
    );
  });
  it("the same file is named before anything else", () => {
    expect(foundLine(answer({ same: "itm_a" as ItemID, nearest: 0 }), false)).toBe(
      "This picture is in the library already. It comes first.",
    );
  });
  it("without an answer, or with nothing found, there is no line", () => {
    expect(foundLine(null, false)).toBeNull();
    expect(foundLine(answer({ got: 0, nearest: null }), false)).toBeNull();
  });
});

describe("a file with no picture in it", () => {
  it("is named, its name made harmless and short", () => {
    expect(noPicture("Reel.mp4").title).toBe("“Reel.mp4” has no picture to look for");
    expect(noPicture(undefined).title).toBe("There is no picture to look for");
    expect(noPicture(`a\u202egnp.${"x".repeat(200)}`).title).not.toContain("\u202e");
    expect(noPicture("x".repeat(200)).title.length).toBeLessThan(100);
  });
});
