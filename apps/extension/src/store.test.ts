// The release manifest against the store's rules, the app's version and store/listing.md
// (decisions 3 and 4 of lane CW1). check-build.ts runs the same check on every production build.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  checkProductionBuild,
  extensionVersion,
  ICON_SIZES,
  isChromeVersion,
  listingPermissions,
  listingShortDescription,
  MINIMUM_CHROME,
  OPTIONAL_PERMISSIONS,
  PERMISSIONS,
} from "./build-check.ts";

const listing = readFileSync(new URL("../store/listing.md", import.meta.url), "utf8");
const appVersionSwift = readFileSync(
  new URL("../../../native/Sources/SquurlModels/AppVersion.swift", import.meta.url),
  "utf8",
);
const swift = (version: string) =>
  `public enum AppVersion {\n    public static let current = "${version}"\n}\n`;

describe("the extension's version", () => {
  test("is the app's as three numbers", () => {
    expect(extensionVersion(swift("0.9"))).toBe("0.9.0");
    expect(extensionVersion(swift("1.0"))).toBe("1.0.0");
    expect(extensionVersion(swift("1.0.1"))).toBe("1.0.1");
  });

  test("fails the build in one sentence on any other form or a missing line", () => {
    for (const bad of ["1", "1.0.0.0", "01.0", ""]) {
      expect(() => extensionVersion(swift(bad)), bad).toThrow(
        `AppVersion.swift must hold public static let current = "<version>" with two or three numbers, such as "0.9" or "1.0.1"; it holds "${bad}".`,
      );
    }
    expect(() => extensionVersion("public enum AppVersion {}")).toThrow("it holds no such line.");
    const two = `${swift("0.9")}    public static let current = "1.0"\n`;
    expect(() => extensionVersion(two)).toThrow("it holds 2 such lines.");
    expect(extensionVersion(`// public static let current = "0.8"\n${swift("0.9")}`)).toBe("0.9.0");
    expect(() => extensionVersion(swift("0.9\n1.0"))).toThrow("it holds no such line.");
    expect(() => extensionVersion(swift("1.0".repeat(5000)))).toThrow(/^AppVersion[^\n]*\.$/);
  });

  test("the real AppVersion.swift gives a version Chrome takes", () => {
    expect(isChromeVersion(extensionVersion(appVersionSwift))).toBe(true);
  });

  test("Chrome's rule", () => {
    for (const good of ["0.0.0.1", "0.9.0", "65535.0", "1"])
      expect(isChromeVersion(good)).toBe(true);
    for (const bad of ["0.0.0", "0", "1.01", "65536", "1.2.3.4.5", "1.a", ""]) {
      expect(isChromeVersion(bad), bad).toBe(false);
    }
  });
});

describe("the listing", () => {
  test("its short description fits the store's 132 characters", () => {
    const short = listingShortDescription(listing);
    expect(short).toBe(
      "Save images, videos, links and pages to Squurl, the free design library on your Mac.",
    );
    expect(short?.length).toBeLessThanOrEqual(132);
  });

  test("a listing with CRLF line ends or a heading with trailing spaces is not read", () => {
    expect(listingShortDescription(listing.replaceAll("\n", "\r\n"))).toBeUndefined();
    expect(listingPermissions(listing.replaceAll("\n", "\r\n"))).toEqual([]);
    const spaced = listing.replace("### Short description", "### Short description  ");
    expect(listingShortDescription(spaced)).toBeUndefined();
  });

  test("its permission headings are the build's four and the optional one, in the manifest's order", () => {
    expect(listingPermissions(listing)).toEqual([...PERMISSIONS, ...OPTIONAL_PERMISSIONS]);
  });
});

describe("the release manifest", () => {
  const icons = Object.fromEntries(ICON_SIZES.map((s) => [s, `icon/${s}.png`]));
  const files = Object.fromEntries(ICON_SIZES.map((s) => [`icon/${s}.png`, "PNG"]));
  const release = { version: "0.9.0", listing };
  const good = {
    manifest_version: 3,
    name: "Squurl",
    description: listingShortDescription(listing),
    version: "0.9.0",
    minimum_chrome_version: MINIMUM_CHROME,
    permissions: [...PERMISSIONS],
    optional_permissions: [...OPTIONAL_PERMISSIONS],
    icons,
    action: { default_popup: "popup.html", default_icon: icons },
  };

  test("a good one passes", () => {
    expect(checkProductionBuild(good, files, release)).toEqual([]);
  });

  test("each rule refuses its bad manifest", () => {
    const refused = (manifest: Record<string, unknown>, more = files) =>
      checkProductionBuild(manifest, more, release);
    expect(refused({ ...good, manifest_version: 2 })).toEqual(["manifest_version must be 3"]);
    expect(refused({ ...good, name: "Squurl Saver" })).toEqual(['name must be "Squurl"']);
    expect(refused({ ...good, minimum_chrome_version: "88" })).toEqual([
      'minimum_chrome_version must be "123"',
    ]);
    expect(refused({ ...good, description: "Save images to Squurl." })).toEqual([
      "description must be the short description in store/listing.md",
    ]);
    const long = "x".repeat(133);
    expect(
      checkProductionBuild({ ...good, description: long }, files, {
        ...release,
        listing: listing.replace(good.description ?? "", long),
      }),
    ).toEqual(["description must be at most 132 characters"]);
    for (const hidden of ["\u202e", "\u200b", "\u0007"]) {
      const odd = `${good.description}${hidden}`;
      expect(
        checkProductionBuild({ ...good, description: odd }, files, {
          ...release,
          listing: listing.replace(good.description ?? "", odd),
        }),
      ).toEqual(["description must be plain text"]);
    }
    expect(refused({ ...good, version: "0.0.0" })).toEqual([
      "version must be 0.9.0, the app's version as three numbers",
    ]);
    expect(refused({ ...good, permissions: [...PERMISSIONS].reverse() })).toEqual([
      "permissions must be the headings of store/listing.md's permissions, in order",
    ]);
    expect(refused({ ...good, permissions: [...PERMISSIONS, "tabs"] })).toHaveLength(2);
    expect(refused({ ...good, key: "MIIB" })).toEqual(['manifest must not have "key"']);
    expect(refused({ ...good, host_permissions: ["https://*/*"] })).toEqual([
      'manifest must not have "host_permissions"',
    ]);
    expect(refused(good, { ...files, "background.js": 'fetch("http://localhost:8080")' })).toEqual([
      "background.js contains localhost",
    ]);
    expect(refused(good, { ...files, "popup.js": "ws://127.0.0.1:9" })).toEqual([
      "popup.js contains 127.0.0.1",
    ]);
  });
});
