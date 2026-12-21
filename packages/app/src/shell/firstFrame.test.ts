import { describe, expect, it } from "vitest";
import { firstScreen } from "./firstFrame.ts";

const base = { error: false, mode: "library" as const, loading: false, starting: false };

describe("firstScreen", () => {
  it("waits while the library's first answer is on its way", () => {
    expect(firstScreen({ ...base, loading: true })).toBeNull();
    expect(firstScreen({ ...base, loading: true, starting: true })).toBeNull();
  });

  it("names the library, the welcome, an error and the collections", () => {
    expect(firstScreen(base)).toBe("library");
    expect(firstScreen({ ...base, starting: true })).toBe("welcome");
    expect(firstScreen({ ...base, loading: true, error: true })).toBe("error");
    expect(firstScreen({ ...base, loading: true, mode: "collections" })).toBe("collections");
  });
});
