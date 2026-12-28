// The permission to run something in a page, and its three uses. The extension does not have it: it is
// asked for inside the press on Capture Whole Page or Choose Pictures…, or on the save of a picture, a
// video or a page, and given back when the page is done, stopped or failed, and at the next start should
// it have been left over. This is the only
// file that may name it; src/build-check.ts knows the calls below by how they are written and fails
// the build on any other.
import { inPage } from "./in-page.ts";
import { makersInPage } from "./in-page-makers.ts";
import { picturesInPage } from "./in-page-pictures.ts";
import { MOST_THINGS } from "./page-pictures.ts";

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

/**
 * Runs `picturesInPage` in the tab's top frame, after a scroll to the page's end and back where that
 * is asked for. Its answer is somebody else's text: `picturesOf` reads it.
 */
export async function lookForPictures(tabId: number, scroll: boolean): Promise<unknown> {
  const first = scroll ? 1 : 0;
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId },
    func: picturesInPage,
    args: [first, MOST_THINGS],
  });
  return frame?.result;
}

/** The most marked names that are looked at, and characters of a page's JSON-LD. */
const MOST_NAMES = 2000;
const MOST_CHARACTERS = 2_000_000;

/** Runs `makersInPage` in the tab's top frame. Somebody else's text: `makersFrom` reads it. */
export async function lookForMakers(tabId: number): Promise<unknown> {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId },
    func: makersInPage,
    args: [MOST_NAMES, MOST_CHARACTERS],
  });
  return frame?.result;
}
