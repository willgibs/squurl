// Checks a built extension before it can ship. Run on every production build by
// scripts/check-build.ts (part of `just build`); the checks themselves are unit-tested.
import { createHash } from "node:crypto";

/** Exactly the permissions right-click save needs, sorted. */
export const PERMISSIONS = ["activeTab", "contextMenus", "nativeMessaging", "storage"];

/** The icon sizes the manifest lists, for the store and the toolbar button (made by `just icons`). */
export const ICON_SIZES = ["16", "32", "48", "128"];

/** Names that exist only in the end-to-end build. */
export const TEST_ONLY_NAMES = ["__squurlTest"];

const FORBIDDEN_KEYS = [
  "host_permissions",
  "optional_permissions",
  "optional_host_permissions",
  "content_scripts",
  "externally_connectable",
  "web_accessible_resources",
  "content_security_policy",
  "key",
];

/** Problems with a production build: its manifest and the text of every file in it. */
export function checkProductionBuild(
  manifest: Record<string, unknown>,
  files: Record<string, string>,
): string[] {
  const problems: string[] = [];
  const permissions = Array.isArray(manifest["permissions"]) ? manifest["permissions"] : [];
  if (JSON.stringify([...permissions].sort()) !== JSON.stringify(PERMISSIONS)) {
    problems.push(`permissions must be exactly ${PERMISSIONS.join(", ")}`);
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
    // The last save is kept in session storage only, which the browser empties when it closes.
    for (const area of ["storage.local", "storage.sync", "storage.managed"]) {
      if (text.includes(area)) problems.push(`${path} uses ${area}`);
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
