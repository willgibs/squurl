// The test server's port, derived from this checkout's path so worktrees never test each other's
// build (SITE_PORT overrides it).
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export function sitePort(): number {
  const env = Number(process.env.SITE_PORT);
  if (Number.isInteger(env) && env > 0 && env < 65536) return env;
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const h = createHash("sha256").update(`site:${dir}`).digest().readUInt16BE(0);
  return 40_000 + (h % 20_000);
}

/** The fixture build's server (the release and the store address of tests/fixtures). */
export function fixturePort(): number {
  return sitePort() + 1;
}

/** Where the fixture build is written (ignored by git and Biome, never deployed). */
export const FIXTURE_DIST = "node_modules/.site-fixture";

/** The fixture build's Chrome Web Store address: plainly not a real listing. */
export const FIXTURE_STORE_URL = "https://chromewebstore.google.com/detail/squurl/fixture";

/** The fixture build's iPhone Shortcut address: plainly not a real Shortcut. */
export const FIXTURE_SHORTCUT_URL = "https://www.icloud.com/shortcuts/fixture";
