import { describe, expect, test } from "vitest";
import { sizeWords, storageAgainMs } from "./librarySize.ts";

// Settings → General's Size row (round 21, SG1): in the real app the first ask starts the
// measurement and answers without a size, so the row showed no value until the next ask, 10 s
// later; the first picture of General (Light, the narrowest) caught it so.

describe("the Size row always has a value", () => {
  test("the size once measured", () => {
    expect(
      sizeWords({ displayPath: "~/Pictures/Squurl/Main.squurllibrary", bytes: 30_300_000 }),
    ).toBe("30.3 MB");
    expect(sizeWords({ displayPath: "~/L", bytes: 0 })).toBe("0 bytes");
  });
  test("while the service measures, and before its first answer", () => {
    expect(sizeWords({ displayPath: "~/Pictures/Squurl/Main.squurllibrary" })).toBe("Measuring…");
    expect(sizeWords(undefined)).toBe("Measuring…");
  });
  test("when the app could not say", () => {
    expect(sizeWords(null)).toBe("Unknown");
  });
});

test("an unknown size is asked again within a second, then less often, never more than every 10 s", () => {
  const again = (asked: number) => storageAgainMs(asked, false);
  expect(again(1)).toBe(250);
  expect([2, 3, 4, 5, 6].map(again)).toEqual([500, 1000, 2000, 4000, 8000]);
  expect([7, 8, 50].map(again)).toEqual([10_000, 10_000, 10_000]);
});

test("a known size can be an old one: it is asked for again while a new measurement may end, then no more", () => {
  const again = (asked: number) => storageAgainMs(asked, true);
  expect([1, 2, 3, 4, 5].map(again)).toEqual([250, 500, 1000, 2000, 4000]);
  expect([6, 7, 50].map(again)).toEqual([null, null, null]);
});
