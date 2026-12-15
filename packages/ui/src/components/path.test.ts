import { describe, expect, it } from "vitest";
import { displayPath, libraryPath, middleTruncatePath } from "./path.ts";

const within = (n: number) => (text: string) => Array.from(text).length <= n;

describe("displayPath", () => {
  it("shows an app bundle, not the program inside it", () => {
    expect(displayPath("/Applications/Claude.app/Contents/MacOS/Claude")).toBe(
      "/Applications/Claude.app",
    );
    expect(
      displayPath("/Applications/Big.app/Contents/Helpers/Helper.app/Contents/MacOS/helper"),
    ).toBe("/Applications/Big.app");
    expect(displayPath("/usr/local/bin/squurl")).toBe("/usr/local/bin/squurl");
    expect(displayPath("/Applications/Claude.app")).toBe("/Applications/Claude.app");
  });

  it("is untrusted text: controls, overrides and invisibles go", () => {
    expect(displayPath("/usr/bin/\u202Eevil\u200B\nname")).toBe("/usr/bin/evil name");
    expect(displayPath("\u200B")).toBe("");
    expect(displayPath(undefined)).toBe("");
  });
});

describe("middleTruncatePath", () => {
  const long = "/Users/you/Projects/squurl/native/.build/xcode/Build/Products/Release/Claude.app";

  it("leaves a path that fits alone", () => {
    expect(middleTruncatePath("/Applications/Claude.app", within(60))).toBe(
      "/Applications/Claude.app",
    );
  });

  it("cuts the middle and keeps the last two parts whole", () => {
    const out = middleTruncatePath(long, within(40));
    expect(out).toBe("/Users/you/Projects/…/Release/Claude.app");
    expect(out.endsWith("/Release/Claude.app")).toBe(true);
    expect(middleTruncatePath(long, within(22))).toBe("…/Release/Claude.app");
  });

  it("keeps the last part whole while it can, then its end", () => {
    expect(middleTruncatePath(long, within(12))).toBe("…/Claude.app");
    expect(middleTruncatePath(`/a/${"x".repeat(80)}.app`, within(10))).toBe("…xxxxx.app");
  });
});

describe("the library's path in Settings", () => {
  // The longest path library.storage gives: 1,024 characters.
  const longest = `~/Pictures/${"Inspiration/".repeat(82)}Moodboards/Main.squurllibrary`;

  it("keeps an ordinary path as it is", () => {
    expect(libraryPath("~/Pictures/Squurl/Main.squurllibrary")).toBe(
      "~/Pictures/Squurl/Main.squurllibrary",
    );
    expect(libraryPath(undefined)).toBe("");
  });

  it("never lets a newline, a direction override or an invisible character through", () => {
    const shown = libraryPath(`~/Pictures/Two\nlines/\u202Egnp.exe/\u200BMain.squurllibrary`);
    expect(shown).not.toMatch(/[\n\u202E\u200B]/);
    expect(shown.endsWith("Main.squurllibrary")).toBe(true);
  });

  it("keeps the longest path whole, then cuts its middle to fit with home and its end shown", () => {
    expect(longest).toHaveLength(1024);
    expect(libraryPath(longest)).toBe(longest);
    const out = middleTruncatePath(libraryPath(longest), within(60));
    expect(out.length).toBeLessThanOrEqual(60);
    expect(out.startsWith("~/Pictures/")).toBe(true);
    expect(out).toContain("/…/");
    expect(out.endsWith("/Moodboards/Main.squurllibrary")).toBe(true);
  });
});
