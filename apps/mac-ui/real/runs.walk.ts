import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AddInput } from "@squurl/api/types";
import { place, search } from "./look.ts";
import { added, expect, type Rig, SAMPLES, test } from "./rig.ts";
import { ours } from "./shell.ts";

/** The nth screenshot of a first run, as it lies in the folder the Mac saves screenshots in. */
function screenshot(rig: Rig, picture: string, second: number, app?: string): AddInput {
  const folder = join(rig.folder, "Shots");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, `Screenshot 2026-12-22 at 3.07.${second} PM.webp`);
  copyFileSync(join(SAMPLES, `${picture}.webp`), path);
  return { kind: "file", path, ...(app && { sourceTitle: app }) };
}

test("a run of screenshots is one stack, is opened, and is sorted with one key and one undo", async ({
  squurl,
}) => {
  const { page, core } = squurl;
  const [other, first, second, third] = await added(
    squurl,
    screenshot(squurl, "brand-11", 40, "Tideline"),
    screenshot(squurl, "print-23", 10, "Harbor"),
    screenshot(squurl, "prod-01", 20, "Harbor"),
    screenshot(squurl, "food-02", 30, "Harbor"),
  );
  if (!first || !second || !third || !other) throw new Error("four were added");
  const { collection } = await core.call("collections.create", { name: "Onboarding" });
  const inbox = async () =>
    (await core.call("items.query", { filter: { scope: "unsorted" } })).rows.map(([id]) => id);
  /** The ids on each card, those of a stack in their order. */
  const lies = () =>
    page.evaluate(() => {
      const rows = window.__squurlShell?.grid?.controller.rows;
      return Array.from({ length: rows?.count ?? 0 }, (_, i) => rows?.idsAt(i).map(String));
    });

  const both = [[first, second, third], [other]];
  await place(page, "inbox").click();
  await expect.poll(lies).toEqual(both);
  expect(await inbox()).toHaveLength(4);
  const stack = page.getByRole("option", { name: "3 screenshots of Harbor" });
  await stack.dblclick();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Inbox / Harbor");
  await expect.poll(lies).toEqual([[first], [second], [third]]);
  await page.keyboard.press("Escape");
  await expect(stack).toBeVisible();

  await search(page).fill("harbor");
  await expect
    .poll(async () => (await lies()).flat().sort())
    .toEqual([first, second, third].sort());
  await search(page).fill("");
  await expect.poll(lies).toEqual(both);

  // The newest is of the run, so Sort begins with it: one key files all three.
  await ours(page, "button", "sort").click();
  const bar = page.locator(".sq-sort-bar");
  await expect(bar).toContainText("3 screenshots of Harbor");
  // Nothing is filed before its picture is there to be seen.
  await expect(page.locator(".sq-morph")).toBeVisible();
  await page.keyboard.press("1");
  await expect.poll(inbox).toEqual([other]);
  const filed = { filter: { collectionIds: [collection.id] } };
  expect((await core.call("items.query", filed)).rows).toHaveLength(3);
  await page.keyboard.press("Meta+z");
  await expect(bar).toContainText("3 screenshots of Harbor");
  await expect.poll(async () => (await inbox()).length).toBe(4);
  expect((await core.call("items.query", filed)).rows).toHaveLength(0);
  await ours(page, "button", "done").click();
  await expect.poll(lies).toEqual(both);
});
