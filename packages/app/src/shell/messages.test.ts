import { describe, expect, it } from "vitest";
import { failureMessage } from "./messages.ts";

describe("failureMessage", () => {
  it("names one file and why", () => {
    expect(failureMessage([{ name: "big.mov", reason: "too_large" }])).toBe(
      "Could not add big.mov: it is larger than 20 MB",
    );
    expect(
      failureMessage([{ name: "x.png", reason: "refused", message: "the image is damaged" }]),
    ).toBe("Could not add x.png: the image is damaged");
  });

  it("gives the shared reason for several files, and a count per reason otherwise", () => {
    const big = { name: "a.mov", reason: "too_large" as const };
    expect(failureMessage([big, { ...big, name: "b.mov" }])).toBe(
      "Could not add 2 files: they are larger than 20 MB",
    );
    expect(
      failureMessage([big, { ...big, name: "b.mov" }, { name: "c.txt", reason: "unsupported" }]),
    ).toBe("Could not add 3 files (2 too large, 1 not an image or video)");
  });
});
