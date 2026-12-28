import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Collection, ItemID } from "@squurl/api/types";
import { place, shows } from "./look.ts";
import { expect, SAMPLES, test } from "./rig.ts";
import { ours } from "./shell.ts";

test("new saves go to one collection until told otherwise, an agent’s do not", async ({
  squurl,
}) => {
  const { page, core, shell } = squurl;
  const { collection: show } = await core.call("collections.create", { name: "Trade Show" });
  const row = place(page, `collection:${show.id}`);
  const toast = page.locator(".sq-toast");
  const inside = async (): Promise<ItemID[]> => {
    const filter = { collectionIds: [show.id] };
    return (await core.call("items.query", { filter })).rows.map(([id]) => id);
  };
  const savesTo = async () => (await core.call("collections.list", {})).savesTo;

  await row.click({ button: "right" });
  await ours(page, "menuitemcheckbox", "saveHere").click();
  await expect.poll(savesTo).toBe(show.id);
  await expect(toast).toContainText("New items go to Trade Show now");
  await expect(row).toContainText("Trade Show");
  await expect(row.getByRole("img", { name: "New items go here" })).toBeVisible();

  // Add, in the window: it says where, and its Undo takes it out of the library and the collection.
  await place(page, "all").click();
  const file = join(squurl.folder, "risers.webp");
  cpSync(join(SAMPLES, "print-23.webp"), file);
  shell.given.files = [file];
  await ours(page, "button", "add").click();
  await expect.poll(async () => (await inside()).length).toBe(1);
  await expect(toast.filter({ hasText: "Added 1 item to Trade Show" })).toBeVisible();
  await ours(toast.filter({ hasText: "Added 1 item" }), "button", "undo").click();
  await expect.poll(inside).toEqual([]);
  await shows(squurl, []);

  // A watched folder.
  const drop = join(squurl.folder, "Drop");
  mkdirSync(drop);
  await core.call("inbox.addFolder", { path: drop });
  cpSync(join(SAMPLES, "food-02.webp"), join(drop, "plate.webp"));
  await expect.poll(async () => (await inside()).length, { timeout: 60_000 }).toBe(1);
  await expect(
    toast.filter({ hasText: "1 picture arrived in Trade Show from Drop" }),
  ).toBeVisible();

  // An agent that may add: the Inbox, though it can read where the person's own saves go.
  const agent = await squurl.agent("walker", "Walker");
  await page.keyboard.press("Meta+Comma");
  await place(page, "agents").click();
  await ours(page, "button", "turnOnAgents").click();
  await expect(page.getByRole("switch", { checked: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const adding = agent.use("add_items", { inputs: [{ kind: "note", text: "Brass, in Ulm." }] });
  const question = page.getByRole("alertdialog", { name: /^Walker / });
  await expect(question).toBeVisible();
  await ours(question, "radio", "mayAdd").click();
  await expect(async () => {
    await ours(question, "button", "allow").click();
    await expect(question).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  expect((await adding).refused).toBe(false);
  await shows(squurl, 2);
  expect((await inside()).length).toBe(1);

  // The Inbox says that new items pass it by. The next start knows it as well.
  await squurl.quit();
  await squurl.open();
  const next = squurl.page;
  await place(next, "inbox").click();
  await expect(next.locator(".sq-shell-view-line")).toHaveText(/^New items go to Trade Show/);

  // Somebody else deletes the collection: it is said once, and saves go to the Inbox.
  await squurl.core.call("collections.delete", { id: show.id });
  await expect(next.locator(".sq-toast")).toContainText(
    "Trade Show was deleted. New items go to the Inbox again",
  );
  await expect(next.locator(".sq-shell-view-line")).toHaveText(/^Items that are in no collection/);
  const { collections, savesTo: after } = await squurl.core.call("collections.list", {});
  expect([collections as Collection[], after]).toEqual([[], undefined]);
});
