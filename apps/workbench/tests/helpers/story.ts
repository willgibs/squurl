import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";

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

/** Opens one story full-frame with the scheme global set, and waits until it has rendered. */
export async function openStory(page: Page, id: string, scheme: Scheme = "light"): Promise<void> {
  await page.goto(`/iframe.html?id=${id}&viewMode=story&globals=scheme:${scheme}`);
  await page.waitForFunction(
    (s) =>
      document.body.classList.contains("sb-show-main") &&
      !document.body.classList.contains("sb-show-errordisplay") &&
      document.documentElement.dataset.scheme === s &&
      (document.querySelector("#storybook-root")?.childElementCount ?? 0) > 0,
    scheme,
  );
  await page.evaluate(() => document.fonts.ready);
}
