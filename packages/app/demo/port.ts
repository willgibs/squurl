// The demo server's port. Every worktree used to share 4318, so a test run
// could reuse another checkout's server and test its code. The port is now
// derived from this checkout's path (GRID_DEMO_PORT overrides it), and test
// runs never reuse a running server.
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export function demoPort(): number {
  const env = Number(process.env.GRID_DEMO_PORT);
  if (Number.isInteger(env) && env > 0 && env < 65536) return env;
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const h = createHash("sha256").update(dir).digest().readUInt16BE(0);
  return 20_000 + (h % 20_000);
}
