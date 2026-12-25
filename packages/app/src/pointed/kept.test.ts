import type { ItemDetail } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { fullText, refusalOf } from "./kept.ts";

const some = (n: number, words?: string) =>
  Array.from({ length: n }, () => ({ words }) as unknown as ItemDetail);

describe("an item that holds no more details", () => {
  it("says so at 50, counting one on its way", () => {
    expect(fullText(some(49), "picture")).toBeNull();
    const full = "This picture has 50 details, the most it can hold";
    expect(fullText(some(50), "picture")).toBe(full);
    expect(fullText(some(49), "picture", 1)).toBe(full);
    expect(fullText(some(50), "PDF")).toBe("This PDF has 50 details, the most it can hold");
  });
  it("says so at 20,000 characters, counted as the core counts them", () => {
    expect(fullText(some(10, "x".repeat(1999)), "picture")).toBeNull();
    // One emoji is one character, and two of JavaScript's.
    expect(fullText(some(10, "👍".repeat(1999)), "picture")).toBeNull();
    expect(fullText(some(10, "👍".repeat(2000)), "picture")).toMatch(
      /^The details of this picture hold at most 20,000 characters together/,
    );
  });
});

describe("why one was not taken", () => {
  it("is said in a person's words where the core has a reason", () => {
    const full = { code: "CONFLICT", error: { details: { reason: "details_full" } } };
    expect(refusalOf("Could not add the detail", full, "picture")).toBe(
      "Could not add the detail: this picture has 50 details, the most it can hold",
    );
    const words = { ...full, error: { details: { reason: "details_full", of: "words" } } };
    expect(refusalOf("Could not save the words", words, "PDF")).toMatch(
      /^Could not save the words: the details of this PDF hold at most 20,000 characters/,
    );
    expect(refusalOf("Could not save the words", { code: "NOT_FOUND" }, "picture")).toBe(
      "Could not save the words: this detail was removed meanwhile",
    );
    expect(refusalOf("Could not add the detail", { code: "NOT_FOUND" }, "PDF", "item")).toBe(
      "Could not add the detail: this PDF was deleted meanwhile",
    );
  });
  it("is the core's own otherwise", () => {
    expect(refusalOf("Could not add the detail", new Error("the library is away"), "picture")).toBe(
      "Could not add the detail: the library is away",
    );
  });
});
