// The site's few owner decisions, in one place. Read at build time only.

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
