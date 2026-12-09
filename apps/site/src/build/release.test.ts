import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ChangesFileSchema,
  formatDay,
  formatSize,
  ReleaseFileSchema,
  readChanges,
  readRelease,
  releasePath,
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

  it("writes sizes in whole decimal megabytes and days as people read them", () => {
    expect(formatSize(24_117_248)).toBe("24 MB");
    expect(formatSize(23_600_000)).toBe("24 MB");
    expect(formatDay("2026-12-15")).toBe("December 15, 2026");
  });
});
