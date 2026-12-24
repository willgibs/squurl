// The permission to run something in a page, and its one use. The extension does not have it: it is
// asked for inside the press on Capture Whole Page and given back when the page is done, stopped or
// failed, and at the next start should it have been left over. This is the only file that may name
// it; src/build-check.ts knows the calls below by how they are written and fails the build on any
// other.
import { inPage } from "./in-page.ts";

/** In the person's press, or the browser refuses. It asks the person nothing. */
export function askForPage(): Promise<boolean> {
  return chrome.permissions.request({ permissions: ["scripting"] });
}

export function mayReadPage(): Promise<boolean> {
  return chrome.permissions.contains({ permissions: ["scripting"] });
}

export async function giveBackPage(): Promise<void> {
  if (await mayReadPage()) await chrome.permissions.remove({ permissions: ["scripting"] });
}

/** Runs `inPage` in the tab's top frame. Only numbers come back; anything else is nothing. */
export async function runInPage(tabId: number, step: number, at: number): Promise<number[]> {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId },
    func: inPage,
    args: [step, at],
  });
  const answer: unknown = frame?.result;
  return Array.isArray(answer) && answer.every((n) => typeof n === "number" && Number.isFinite(n))
    ? answer
    : [];
}
