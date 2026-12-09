// The site's few owner decisions, in one place. Read at build time only.

/**
 * Whether the pages follow the system appearance ("system") or are always light ("light").
 * The owner approved the light page; the dark one is an option (docs/design/handoff/site.md).
 * Switching is this one line: the build then omits `data-scheme`, declares both color schemes and
 * offers the dark still. The tests cover both values.
 */
export const APPEARANCE: Appearance = "light";

export type Appearance = "light" | "system";

/**
 * STAND-IN: the footer credit, the repository owner's name as in the git history, to confirm.
 * It stays for the owner's launch checklist (LC1): a person's name on a public page is his to
 * confirm.
 */
export const MAKER = "Will Gibson";

/**
 * The Chrome Web Store's page for the extension, once it is listed. Until then (null) "Add to
 * Chrome" and every "Chrome extension" link lead to the download page's "Save from Chrome" section.
 * SQUURL_CHROME_STORE_URL stands in for it in a test build only (apps/site/README.md).
 */
export const CHROME_STORE_URL: string | null = process.env.SQUURL_CHROME_STORE_URL || null;

/**
 * The iPhone Shortcut's iCloud address, once it is published (Will's launch checklist). Until then
 * (null) /iphone shows neither the QR code nor "Add the Shortcut". SQUURL_SHORTCUT_URL stands in for
 * it in a test build only (apps/site/README.md).
 */
export const SHORTCUT_URL: string | null = checkedShortcutUrl(process.env.SQUURL_SHORTCUT_URL);

/** The build stops on an address that is not plain https: it is drawn as a QR code and linked. */
function checkedShortcutUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  // Printable ASCII only: no spaces, control or invisible characters.
  if (/^https:\/\/[\x21-\x7e]+$/.test(raw) && URL.canParse(raw)) return raw;
  throw new Error(`The Shortcut's address must be a plain https address: ${JSON.stringify(raw)}`);
}

/** The attributes the root element and the color-scheme meta get for an appearance. */
export function appearanceAttrs(appearance: Appearance): { html: string; colorScheme: string } {
  return appearance === "light"
    ? { html: ' data-scheme="light"', colorScheme: "light" }
    : { html: "", colorScheme: "light dark" };
}
