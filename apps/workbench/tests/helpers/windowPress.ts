import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";

/** The script the Mac app puts in its page, as it is written there. */
const SCRIPT = readFileSync(
  new URL("../../../../native/Sources/SquurlShell/Bridge/BridgeScript.swift", import.meta.url),
  "utf8",
)
  .split('static let source = #"""')[1]
  ?.split('"""#')[0];

/**
 * Runs that script in the page over a shell that only writes down what it is asked, and answers
 * how often a press has been the window's since the last time it was asked.
 */
export async function overShell(page: Page): Promise<() => Promise<number>> {
  if (!SCRIPT) throw new Error("the app's script is not where it was");
  await page.addInitScript(`
    window.__asked = [];
    Object.defineProperty(window, "webkit", { configurable: true, value: { messageHandlers: {
      squurl: { postMessage: async (m) => { window.__asked.push(m.cmd); return "null"; } } } } });
    ${SCRIPT}`);
  return () =>
    page.evaluate(() => {
      const asked = (window as unknown as { __asked: string[] }).__asked.splice(0);
      return asked.filter((cmd) => cmd === "shell.moveWindow").length;
    });
}
