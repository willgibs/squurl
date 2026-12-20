import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ChangesFileSchema,
  formatDay,
  formatSize,
  type Release,
  ReleaseFileSchema,
  readChanges,
  readRelease,
  releasePath,
  shippedChanges,
} from "./release.ts";

const fixture = fileURLToPath(new URL("../../tests/fixtures/release.json", import.meta.url));

describe("the release files", () => {
  it("release/release.json is null until the first release", () => {
    expect(readRelease(releasePath(""))).toBeNull();
  });

  it("the fixture is a whole release, and SQUURL_RELEASE_FILE is read from apps/site", () => {
    expect(releasePath("tests/fixtures/release.json")).toBe(fixture);
    expect(readRelease(fixture)).toMatchObject({ version: "1.0", installScript: true });
  });

  it("release/changes.json holds 1.0 first, with its five sentences and no date yet", () => {
    const changes = readChanges();
    expect(changes[0]).toMatchObject({ version: "1.0", date: null });
    expect(changes[0]?.changes).toHaveLength(5);
  });

  it("What's new lists only versions that are out", () => {
    const entry = (version: string) => ({ version, date: null, changes: ["One."] });
    const all = ["1.1", "1.0.1", "1.0"].map(entry);
    const release = (version: string) => ({ ...readRelease(fixture), version }) as Release;
    expect(shippedChanges(all, null)).toEqual([]);
    expect(shippedChanges(all, release("1.0.1")).map((c) => c.version)).toEqual(["1.0.1", "1.0"]);
    expect(shippedChanges(all, release("1.1"))).toEqual(all);
    expect(() => shippedChanges(all, release("2.0"))).toThrow("no entry for 2.0");
  });

  it("rejects what the shape does not allow", () => {
    const release = { version: "1.0", date: "2026-12-15", size: 1, url: "https://a.b/c.dmg" };
    expect(ReleaseFileSchema.safeParse({ ...release, installScript: false }).success).toBe(true);
    expect(ReleaseFileSchema.safeParse(release).success).toBe(false);
    expect(
      ReleaseFileSchema.safeParse({ ...release, installScript: false, url: "http://a.b/c.dmg" })
        .success,
    ).toBe(false);
    expect(
      ReleaseFileSchema.safeParse({ ...release, installScript: false, version: "v1" }).success,
    ).toBe(false);
    const entry = { version: "1.0", date: null, changes: ["One."] };
    expect(ChangesFileSchema.safeParse([entry]).success).toBe(true);
    expect(ChangesFileSchema.safeParse([]).success).toBe(false);
    expect(ChangesFileSchema.safeParse([entry, entry]).success).toBe(false);
    expect(ChangesFileSchema.safeParse([{ ...entry, date: "15 December" }]).success).toBe(false);
    expect(ChangesFileSchema.safeParse([{ ...entry, changes: [] }]).success).toBe(false);
  });

  it("rejects hostile values rather than showing them", () => {
    const release = {
      version: "1.0",
      date: "2026-12-15",
      size: 24_117_248,
      url: "https://squurl.com/Squurl-1.0.dmg",
      installScript: false,
    };
    const ok = (o: object) => ReleaseFileSchema.safeParse({ ...release, ...o }).success;
    expect(ok({})).toBe(true);
    for (const version of [
      "1.0\u0007",
      "1.0\u202e",
      "1.\u200b0",
      `1.${"9".repeat(500)}`,
      "1.0.0.0",
    ])
      expect(ok({ version }), JSON.stringify(version)).toBe(false);
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,x",
      "https://squurl.com/\u202ea.dmg",
      "https://squurl.com/a b.dmg",
      'https://squurl.com/"a.dmg',
      "https:squurl.com/a.dmg",
      `https://squurl.com/${"a".repeat(3000)}`,
    ])
      expect(ok({ url }), JSON.stringify(url)).toBe(false);
    for (const date of ["2026-02-30", "2026-13-01", "2026-12-15\n"])
      expect(ok({ date })).toBe(false);
    for (const size of [-1, 0, 1.5, 1e300, "24"]) expect(ok({ size })).toBe(false);
    const said = (line: string) =>
      ChangesFileSchema.safeParse([{ version: "1.0", date: null, changes: [line] }]).success;
    expect(said("Find by color, and by More Like This.")).toBe(true);
    for (const line of [
      "a\u0000b",
      "a\nb",
      "a\u202eb",
      "a\u2066b",
      "a\u200bb",
      "\ufeffa",
      "a\u00adb",
      " a",
      "a ",
      "   ",
      "x".repeat(301),
    ])
      expect(said(line), JSON.stringify(line)).toBe(false);
  });

  it("writes sizes in whole decimal megabytes and days as people read them", () => {
    expect(formatSize(24_117_248)).toBe("24 MB");
    expect(formatSize(23_600_000)).toBe("24 MB");
    expect(formatDay("2026-12-15")).toBe("December 15, 2026");
  });
});
