import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";

export type Scheme = "light" | "dark";

export interface StoryEntry {
  id: string;
  title: string;
  name: string;
  tags: string[];
}

/** Stories from the built Storybook index; tag a story `no-snap` to leave it out of the matrix. */
export function listStories(): StoryEntry[] {
  const index = JSON.parse(
    readFileSync(new URL("../../storybook-static/index.json", import.meta.url), "utf8"),
  ) as { entries: Record<string, StoryEntry & { type: string }> };
  return Object.values(index.entries).filter((e) => e.type === "story");
}

const withoutGutter = new WeakSet<Page>();
/**
 * Playwright starts Chromium with every scroll bar hidden, and on Linux `scrollbar-gutter` keeps the
 * room of a bar all the same: a page nobody ever sees. There the room goes too. Where bars show, and on
 * a Mac, where they lie over the page, nothing changes.
 */
async function noGutterWithoutBars(page: Page): Promise<void> {
  if (withoutGutter.has(page) || page.context().browser()?.browserType().name() !== "chromium")
    return;
  withoutGutter.add(page);
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const taken = (css: string) => {
        const box = document.createElement("div");
        box.style.cssText = `position: absolute; width: 100px; height: 100px; ${css}`;
        document.body.append(box);
        const width = box.offsetWidth - box.clientWidth;
        box.remove();
        return width;
      };
      if (
        taken("overflow-y: scroll") > 0 ||
        taken("overflow-y: auto; scrollbar-gutter: stable") === 0
      )
        return;
      const style = document.createElement("style");
      style.textContent = "* { scrollbar-gutter: auto !important; }";
      document.head.append(style);
    });
  });
}

/** Opens one story full-frame with the scheme global set, and waits until it has rendered. */
export async function openStory(page: Page, id: string, scheme: Scheme = "light"): Promise<void> {
  await noGutterWithoutBars(page);
  await page.goto(`/iframe.html?id=${id}&viewMode=story&globals=scheme:${scheme}`);
  await page.waitForFunction(
    (s) =>
      document.body.classList.contains("sb-show-main") &&
      !document.body.classList.contains("sb-show-errordisplay") &&
      document.documentElement.dataset.scheme === s &&
      (document.querySelector("#storybook-root")?.childElementCount ?? 0) > 0,
    scheme,
  );
  // The app shell marks itself while its first loads are in flight. Wait on that, however long
  // a loaded machine takes, never on a fixed time; a story that is meant never to settle (the
  // loading state) says so with data-never-settles.
  await page.waitForFunction(
    () =>
      !document.querySelector("[data-settling]") ||
      !!document.querySelector("[data-never-settles]"),
  );
  await page.evaluate(() => document.fonts.ready);
}

/**
 * Mounts a story's window again and waits for the new one. A remount is a React update that lands
 * after `evaluate` returns, so a test that acts at once can reach the old element: hold one
 * element of the old mount, remount, wait until it has left the document and nothing settles.
 */
export async function remountStory(
  page: Page,
  old: Locator,
  remount: () => unknown,
): Promise<void> {
  const el = await old.elementHandle();
  await page.evaluate(remount);
  await page.waitForFunction((e) => !e?.isConnected, el);
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}

/**
 * Waits until an element and everything in it is at rest: not entering or leaving (Base UI's
 * `data-starting-style` and `data-ending-style`) and with no animation or transition running. A
 * pointer sent to a surface still moving can land beside it, and a hover is one position.
 */
export async function atRest(target: Locator): Promise<void> {
  const el = await target.elementHandle();
  await target
    .page()
    .waitForFunction(
      (e) =>
        !!e?.isConnected &&
        !e.closest("[data-starting-style], [data-ending-style]") &&
        !e.querySelector("[data-starting-style], [data-ending-style]") &&
        e.getAnimations({ subtree: true }).every((a) => a.playState !== "running"),
      el,
    );
}

/** Where something is once it stands still, as a shelf whose place follows what the others hold. */
export async function boxAtRest(what: Locator) {
  for (let was = await what.boundingBox(); ; ) {
    await what.page().waitForTimeout(100);
    const now = await what.boundingBox();
    if (now && was?.y === now.y) return now;
    was = now;
  }
}
