// One collection takes new items until told otherwise: where that is said, and how it is set and ended.
import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const open = (page: Page, story: string) => openStory(page, `app-saves-here--${story}`);
const rail = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Collections" }).getByRole("link", { name });
const sign = (page: Page) =>
  page
    .getByRole("navigation", { name: "Collections" })
    .getByRole("img", { name: "New items go here" });
const here = (page: Page) =>
  page.getByRole("menuitemcheckbox", { name: "Save New Items Here", exact: true });
const toast = (page: Page, text: string) => page.locator(".sq-toast", { hasText: text });
const inboxLine = (page: Page) => page.locator(".sq-shell-view-line");
const savesTo = (page: Page) =>
  page.evaluate(async () => {
    const list = await window.__savesHere?.agent.call("collections.list", {});
    return list?.collections.find((c) => c.id === list.savesTo)?.name;
  });

test("a row's menu sets it and ends it, one collection at a time", async ({ page }) => {
  await open(page, "before");
  await expect(sign(page)).toHaveCount(0);
  await rail(page, "Trade Show").click({ button: "right" });
  await expect(here(page)).toHaveAttribute("aria-checked", "false");
  await here(page).click();
  await expect(toast(page, "New items go to Trade Show now")).toBeVisible();
  await expect(rail(page, "Trade Show").getByRole("img")).toHaveAccessibleName("New items go here");

  await rail(page, "Posters").click({ button: "right" });
  await here(page).click();
  await expect.poll(() => savesTo(page)).toBe("Posters");
  await expect(sign(page)).toHaveCount(1);

  await rail(page, "Posters").click({ button: "right" });
  await expect(here(page)).toHaveAttribute("aria-checked", "true");
  await here(page).click();
  await expect(toast(page, "New items go to the Inbox again")).toBeVisible();
  await expect(sign(page)).toHaveCount(0);
  await toast(page, "New items go to the Inbox again")
    .getByRole("button", { name: "Undo" })
    .click();
  await expect.poll(() => savesTo(page)).toBe("Posters");
});

test("its page says it in the head, and Stop there ends it by the keys alone", async ({ page }) => {
  await open(page, "in-it");
  const stop = page.getByRole("button", { name: "Stop Saving New Items Here" });
  await expect(stop).toBeVisible();
  await stop.press("Enter");
  await expect.poll(() => savesTo(page)).toBeUndefined();
  await expect(stop).toHaveCount(0);
});

test("the Inbox says where new items go, and leads there", async ({ page }) => {
  await open(page, "the-inbox");
  await expect(inboxLine(page)).toContainText("New items go to Trade Show");
  await inboxLine(page).getByRole("link", { name: "Trade Show" }).click();
  await expect(rail(page, "Trade Show")).toHaveAttribute("aria-current", "page");
});

test("a paste names no place and goes there from anywhere; a drop on another collection does not", async ({
  page,
}) => {
  const give = (how: "paste" | "drop", url: string) =>
    page.evaluate(
      ([how, url]) => {
        const data = new DataTransfer();
        data.setData(how === "drop" ? "text/uri-list" : "text/plain", url);
        const on = { bubbles: true, cancelable: true };
        const target = document.querySelector("main [role='listbox']") ?? document.body;
        target.dispatchEvent(
          how === "drop"
            ? new DragEvent("drop", { ...on, dataTransfer: data })
            : new ClipboardEvent("paste", { ...on, clipboardData: data }),
        );
      },
      [how, url] as const,
    );
  await open(page, "the-inbox");
  await give("paste", "https://example.org/lamps");
  await expect(toast(page, "Added a link to Trade Show")).toBeVisible();
  await rail(page, "Posters").click();
  await expect(rail(page, "Posters")).toHaveAttribute("aria-current", "page");
  await give("drop", "https://example.org/posters");
  await expect(toast(page, "Added a link to Posters")).toBeVisible();
  await give("paste", "https://example.org/stands");
  const links = (name: string) =>
    page.evaluate((name) => {
      const { library, id } = window.__savesHere ?? {};
      if (!library || !id) throw new Error("the story's library");
      const urls = [...library.tables.collection_item.forOwner(id(name))].map(
        ([, { itemId }]) => library.tables.item.get(itemId)?.url,
      );
      return urls.filter((url) => url?.startsWith("https://example.org/"));
    }, name);
  await expect
    .poll(() => links("Trade Show"))
    .toEqual(["https://example.org/lamps", "https://example.org/stands"]);
  expect(await links("Posters")).toEqual(["https://example.org/posters"]);
});

test("the palette has it for the collection that is open", async ({ page }) => {
  await open(page, "before");
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Save New Items");
  await page.getByRole("option", { name: /Save New Items Here/ }).click();
  await expect.poll(() => savesTo(page)).toBe("Trade Show");
});

test("somebody else deletes the collection: said once, and its Undo there brings it back", async ({
  page,
}) => {
  await open(page, "the-inbox");
  await expect(inboxLine(page)).toContainText("New items go to");
  const batch = await page.evaluate(async () => {
    const { agent, id } = window.__savesHere ?? {};
    if (!agent || !id) throw new Error("the story's library");
    return (await agent.call("collections.delete", { id: id("Trade Show") })).activityId;
  });
  await expect(
    toast(page, "Trade Show was deleted. New items go to the Inbox again"),
  ).toBeVisible();
  await expect(inboxLine(page)).not.toContainText("New items go to");
  await page.evaluate(
    (id) => window.__savesHere?.agent.call("history.undo", { target: { kind: "activity", id } }),
    batch as NonNullable<typeof batch>,
  );
  await expect(inboxLine(page)).toContainText("New items go to Trade Show");
});
