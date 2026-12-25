// The browser the walks run in: WebKit, which the app is, or Chromium while a display of this Mac
// sleeps, for WebKit draws nothing then. This only looks; no display is woken for a test.
// `node engine.ts` prints it, and `SQUURL_REAL_ENGINE` names one by hand.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export function engine(): "webkit" | "chromium" {
  const named = process.env.SQUURL_REAL_ENGINE;
  if (named === "webkit" || named === "chromium") return named;
  if (named) throw new Error(`SQUURL_REAL_ENGINE is webkit or chromium, not “${named}”`);
  const displays = execFileSync("/usr/sbin/system_profiler", ["SPDisplaysDataType"], {
    encoding: "utf8",
  });
  return /Display Asleep: Yes/.test(displays) ? "chromium" : "webkit";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(engine());
