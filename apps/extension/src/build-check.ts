// Checks a built extension before it can ship. Run on every production build by
// scripts/check-build.ts (part of `just build`); the checks themselves are unit-tested.
import { createHash } from "node:crypto";
import { APP_VERSION_PATTERN } from "./state.ts";

/** Exactly the permissions the extension is installed with, sorted. */
export const PERMISSIONS = ["activeTab", "contextMenus", "nativeMessaging", "storage"];

/** The one the extension may ask for, inside a press that reads the page, and gives back. */
export const OPTIONAL_PERMISSIONS = ["scripting"];

/** The icon sizes the manifest lists, for the store and the toolbar button (made by `just icons`). */
export const ICON_SIZES = ["16", "32", "48", "128"];

/** Names that exist only in the end-to-end build. */
export const TEST_ONLY_NAMES = ["__squurlTest"];

const FORBIDDEN_KEYS = [
  "host_permissions",
  "optional_host_permissions",
  "content_scripts",
  "externally_connectable",
  "web_accessible_resources",
  "content_security_policy",
  "key",
];

/** The one source file that may use storage that stays when Chrome closes. */
export const KEEPER = "kept.ts";

/**
 * All it may do there, as it is written and as the build writes it: read one key, and set that key
 * to what a comparison gives, so to true or false.
 */
const KEPT_CALLS = [
  /\bchrome\.storage\.local\.get\((["'`])pagePicture\1\)/g,
  /\bchrome\.storage\.local\.set\(\{\s*pagePicture:\s*[\w$]+\s*===\s*(?:true|!0)\s*\}\)/g,
];

/** The one source file that may name the optional permission. */
export const ASKER = "scripting.ts";

/**
 * All that may be done with it, as it is written and as the build writes it: ask, look, give back,
 * and run one function with two numbers in the top frame of one tab, in the extension's own world.
 */
const PAGE_CALLS = [
  /\bchrome\.permissions\.(?:request|contains|remove)\(\{\s*permissions:\s*\[(["'`])scripting\1\],?\s*\}\)/g,
  /\bchrome\.scripting\.executeScript\(\{\s*target:\s*\{\s*tabId(?::\s*[\w$]+)?\s*\},\s*func:\s*[\w$]+,\s*args:\s*\[\s*[\w$]+,\s*[\w$]+\s*\],?\s*\}\)/g,
];
/** Words that reach a page, or ask for more, in any other way. */
const PAGE_WORDS =
  /\bscripting\b|\b(?:executeScript|insertCSS|removeCSS|registerContentScripts|updateContentScripts|userScripts|allFrames|permissions\s*[.[]\s*["'`]?(?:request|remove|addHostAccessRequest))\b/;

/** Where the build puts those calls: in the worker and in the popup's script. */
const KEPT_IN = /^(?:background\.js|chunks\/popup-[\w-]+\.js)$/;

/** Storage that stays, by the names it is reached with. The last save is in session storage. */
const AREAS = ["storage.local", "storage.sync", "storage.managed"];
/** The other ways a page or a worker has to leave something behind, by the bare word: whatever it
 * is taken from or called afterwards, the word itself stands once in the build. */
const OTHER_STORES = [
  "localStorage",
  "indexedDB",
  "caches",
  "cookie",
  "cookieStore",
  "sharedStorage",
  "openDatabase",
  "getDirectory",
  "webkitRequestFileSystem",
  "webkitResolveLocalFileSystemURL",
  "webkitPersistentStorage",
  "webkitTemporaryStorage",
  "webkitStorageInfo",
  "showSaveFilePicker",
  "showOpenFilePicker",
  "showDirectoryPicker",
  "download",
  "downloads",
];

/** The kinds of file a build has. Chrome runs a script whatever its file is called, unless it is a
 * picture, so every other kind is read, and one that is not on the list fails the build. */
const READ_KINDS = /\.(?:js|html|css)$|^manifest\.json$/;
const PICTURES = /\.png$/;

/** The store's limit on the manifest's `description` (and so on the store's short line). */
export const DESCRIPTION_MAX = 132;

/**
 * The oldest Chrome the store offers the extension to: the panel's note and its collection menu take
 * the size of their text by `field-sizing`, which came with 123.
 */
export const MINIMUM_CHROME = "123";

/** What the release manifest is held to beyond the code: the app's version and the listing. */
export interface Release {
  /** The extension's version, from `extensionVersion` of AppVersion.swift. */
  version: string;
  /** The text of apps/extension/store/listing.md. */
  listing: string;
}

/** Chrome's rule for `version`: one to four integers, 0 to 65535, no leading zero, not all zero. */
export function isChromeVersion(version: string): boolean {
  const parts = version.split(".");
  if (parts.length > 4) return false;
  if (!parts.every((p) => /^(0|[1-9]\d{0,4})$/.test(p) && Number(p) <= 65535)) return false;
  return parts.some((p) => p !== "0");
}

/**
 * The extension's version from the text of native/Sources/SquurlModels/AppVersion.swift: the
 * app's version (`public static let current = "<x>"`, VS1's form) written as three numbers, so
 * "0.9" is "0.9.0" and "1.0.1" stays. The native host's floor reads three numbers only.
 */
export function extensionVersion(appVersionSwift: string): string {
  // Exactly one such line, whole (not in a comment); a second one is never guessed between.
  const lines = [
    ...appVersionSwift.matchAll(/^\s*public static let current = "([^"\r\n]*)"\s*$/gm),
  ];
  const found = lines.length === 1 ? lines[0]?.[1] : undefined;
  const version =
    found !== undefined && APP_VERSION_PATTERN.test(found)
      ? [...found.split("."), "0"].slice(0, 3).join(".")
      : undefined;
  if (version === undefined || !isChromeVersion(version)) {
    throw new Error(
      `AppVersion.swift must hold public static let current = "<version>" with two or three numbers, such as "0.9" or "1.0.1"; it holds ${found !== undefined ? `"${found}"` : lines.length === 0 ? "no such line" : `${lines.length} such lines`}.`,
    );
  }
  return version;
}

/** The lines of one section of listing.md: under `heading`, up to the next heading of its level. */
function section(listing: string, heading: string): string[] {
  const lines = listing.split("\n");
  const level = heading.split(" ")[0] ?? "";
  const start = lines.indexOf(heading);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(
    (l) => /^#+ /.test(l) && (l.split(" ")[0] ?? "").length <= level.length,
  );
  return end < 0 ? rest : rest.slice(0, end);
}

/** The listing's short description: the first line under "### Short description". */
export function listingShortDescription(listing: string): string | undefined {
  return section(listing, "### Short description").find((l) => l.trim() !== "");
}

/** The listing's permission headings, in order, under "### Permission justifications". */
export function listingPermissions(listing: string): string[] {
  return section(listing, "### Permission justifications")
    .filter((l) => l.startsWith("#### "))
    .map((l) => l.slice(5).trim());
}

/** Problems of the release manifest against the store's rules, the app's version and listing.md. */
function checkRelease(manifest: Record<string, unknown>, release: Release): string[] {
  const problems: string[] = [];
  if (manifest["manifest_version"] !== 3) problems.push("manifest_version must be 3");
  if (manifest["name"] !== "Squurl") problems.push('name must be "Squurl"');
  const description = manifest["description"];
  const short = listingShortDescription(release.listing);
  if (description !== short) {
    problems.push("description must be the short description in store/listing.md");
  }
  if (typeof description !== "string" || description.length > DESCRIPTION_MAX) {
    problems.push(`description must be at most ${DESCRIPTION_MAX} characters`);
  }
  // The store's rule: "A plain text string". No control, invisible or direction character.
  if (typeof description === "string" && /[\p{Cc}\p{Cf}]/u.test(description)) {
    problems.push("description must be plain text");
  }
  if (manifest["version"] !== release.version) {
    problems.push(`version must be ${release.version}, the app's version as three numbers`);
  }
  if (manifest["minimum_chrome_version"] !== MINIMUM_CHROME) {
    problems.push(`minimum_chrome_version must be "${MINIMUM_CHROME}"`);
  }
  const optional = manifest["optional_permissions"];
  const permissions = JSON.stringify([
    ...((manifest["permissions"] as unknown[] | undefined) ?? []),
    ...(Array.isArray(optional) ? optional : []),
  ]);
  if (permissions !== JSON.stringify(listingPermissions(release.listing))) {
    problems.push("permissions must be the headings of store/listing.md's permissions, in order");
  }
  return problems;
}

/** The areas that stay which `text` uses, once the calls that are allowed there are taken out. */
function areasIn(text: string, mayKeep: boolean): { areas: string[]; rest: string } {
  const rest = mayKeep ? KEPT_CALLS.reduce((left, call) => left.replace(call, ""), text) : text;
  return { areas: AREAS.filter((area) => rest.includes(area)), rest };
}

/**
 * What a built file keeps after Chrome closes, other than the one choice of `KEEPER`: as far as it
 * can be read there. A name that is put together while the code runs is out of its sight.
 */
function storageProblems(path: string, text: string): string[] {
  if (PICTURES.test(path)) return [];
  if (!READ_KINDS.test(path)) return [`${path} is a kind of file this check does not know`];
  const { areas, rest } = areasIn(text, KEPT_IN.test(path));
  const problems = areas.map((area) => `${path} uses ${area}`);
  const words = new Set(text.match(/[\w$]+/g));
  for (const store of OTHER_STORES) if (words.has(store)) problems.push(`${path} uses ${store}`);
  // The permission is named there, and held to the list above.
  if (path === "manifest.json") return problems;
  // By another name, a computed one or taken apart: what is left must not speak of storage at all.
  const left = rest.replace(/\bchrome\.storage\.session\b/g, "");
  if (areas.length === 0 && /\bstorage\b/.test(left)) {
    problems.push(`${path} reaches storage in a way this check does not know`);
  }
  return problems;
}

/** Whether `text` runs something in a page, or asks to, in a way other than the ones allowed. */
function reachesPages(text: string): boolean {
  return PAGE_WORDS.test(PAGE_CALLS.reduce((left, call) => left.replace(call, ""), text));
}

const withoutComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** The sources, by their path in src/: only `KEEPER` may name storage that stays, and only `ASKER`
 * the permission to run something in a page. */
export function checkSources(files: Record<string, string>): string[] {
  return Object.entries(files).flatMap(([path, text]) => {
    const problems = areasIn(text, path === KEEPER).areas.map((area) => `src/${path} uses ${area}`);
    // The import of that file names it, and nothing else may.
    const code = withoutComments(text).replace(/from "(?:\.{1,2}\/)+scripting\.ts"/g, "");
    if (path === ASKER ? reachesPages(code) : PAGE_WORDS.test(code)) {
      problems.push(`src/${path} reaches into pages`);
    }
    return problems;
  });
}

/**
 * Problems with a production build: its manifest and the text of every file in it. With `release`,
 * also the store's rules (scripts/check-build.ts always passes it).
 */
export function checkProductionBuild(
  manifest: Record<string, unknown>,
  files: Record<string, string>,
  release?: Release,
): string[] {
  const problems: string[] = release === undefined ? [] : checkRelease(manifest, release);
  const permissions = Array.isArray(manifest["permissions"]) ? manifest["permissions"] : [];
  if (JSON.stringify([...permissions].sort()) !== JSON.stringify(PERMISSIONS)) {
    problems.push(`permissions must be exactly ${PERMISSIONS.join(", ")}`);
  }
  if (JSON.stringify(manifest["optional_permissions"]) !== JSON.stringify(OPTIONAL_PERMISSIONS)) {
    problems.push(`optional_permissions must be exactly ${OPTIONAL_PERMISSIONS.join(", ")}`);
  }
  for (const key of FORBIDDEN_KEYS) {
    if (key in manifest) problems.push(`manifest must not have "${key}"`);
  }
  const action = manifest["action"] as Record<string, unknown> | undefined;
  if (action?.["default_popup"] !== "popup.html") problems.push("the action must open popup.html");
  for (const [where, icons] of [
    ["icons", manifest["icons"]],
    ["action.default_icon", action?.["default_icon"]],
  ] as const) {
    const listed = (icons ?? {}) as Record<string, string>;
    for (const size of ICON_SIZES) {
      const file = listed[size];
      if (file === undefined) problems.push(`${where} has no ${size} px icon`);
      else if (!(file in files)) problems.push(`${where} lists ${file}, which is not in the build`);
    }
  }
  for (const [path, text] of Object.entries(files)) {
    problems.push(...storageProblems(path, text));
    if (path !== "manifest.json" && !PICTURES.test(path) && reachesPages(text)) {
      problems.push(`${path} reaches into pages in a way this check does not know`);
    }
    // The extension talks only to the app, through native messaging: no local server either.
    for (const local of ["localhost", "127.0.0.1"]) {
      if (text.includes(local)) problems.push(`${path} contains ${local}`);
    }
    for (const name of TEST_ONLY_NAMES) {
      if (text.includes(name)) problems.push(`${path} contains the test-only name ${name}`);
    }
  }
  return problems;
}

/** Chrome's extension id for a manifest `key`: SHA-256 of the DER key, 32 hex digits as a-p. */
export function extensionIdFromKey(base64Der: string): string {
  const hex = createHash("sha256").update(Buffer.from(base64Der, "base64")).digest("hex");
  return Array.from(hex.slice(0, 32), (c) => String.fromCharCode(97 + Number.parseInt(c, 16))).join(
    "",
  );
}

/** The base64 DER body of a PEM public key. */
export function pemBody(pem: string): string {
  return pem
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("-----"))
    .join("");
}
