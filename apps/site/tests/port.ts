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
