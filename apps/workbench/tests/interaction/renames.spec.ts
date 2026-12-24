import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A name changed elsewhere (by an agent, or on another page) shows everywhere here: in the caption
// of a card found by its picture's text, and in the Inspector also when the read after the change
// was refused.

const captioned = (page: Page) => page.locator(".sq-grid-card[aria-description]");
/** Changes the picture the story found by its text, or its tag, as another window would. */
const elsewhere = (page: Page, change: "title" | "plain title" | "tag" | "plain tag") =>
  page.evaluate(async (change) => {
    const m = window.__searchPaletteMock;
    const id = m?.read[0];
    if (!m || !id) throw new Error("no story");
    if (change === "title") await m.client.call("items.update", { id, title: "Harbor poster" });
    if (change === "plain title") await m.client.call("items.update", { id, title: "Summer" });
    if (change === "tag") await m.client.call("tags.add", { itemIds: [id], name: "harbor" });
    if (change === "plain tag") {
      const { tags } = await m.client.call("tags.list", {});
      const tag = tags.find((t) => t.name === "harbor");
      if (tag) await m.client.call("tags.rename", { id: tag.id, name: "quay" });
    }
  }, change);

test("the caption goes when a new title or tag explains the match, and comes back", async ({
  page,
}) => {
  await openStory(page, "app-search-palette--picture-text");
  await expect(captioned(page)).toHaveCount(1);
  for (const what of ["title", "tag"] as const) {
    await elsewhere(page, what);
    await expect(captioned(page)).toHaveCount(0);
    await elsewhere(page, `plain ${what}`);
    await expect(captioned(page)).toHaveCount(1);
  }
});

const title = (page: Page) => page.locator(".sq-shell-inspector-title");
const chips = (page: Page) => page.getByRole("list", { name: "Collections and tags" });
const calls = (page: Page, command: string) =>
  page.evaluate((c) => window.__inspectorMock?.calls.filter((x) => x === c).length ?? 0, command);

for (const [what, command, shows] of [
  ["title", "items.get", (p: Page) => expect(title(p)).toHaveValue("Quay in summer")],
  ["tag", "items.get", (p: Page) => expect(chips(p)).toContainText("quay")],
  ["collection", "collections.list", (p: Page) => expect(chips(p)).toContainText("Quays")],
] as const)
  test(`the Inspector follows a renamed ${what}, also when the read after it was refused`, async ({
    page,
  }) => {
    await openStory(page, "app-inspector--image");
    await expect(chips(page)).toContainText("poster");
    const before = await calls(page, command);
    await page.evaluate(
      async ([what, command]) => {
        const m = window.__inspectorMock;
        if (!m?.id) throw new Error("no story");
        m.refuse = command;
        if (what === "title")
          await m.other.call("items.update", { id: m.id, title: "Quay in summer" });
        if (what === "tag") {
          const { tags } = await m.other.call("tags.list", {});
          const tag = tags.find((t) => t.name === "poster");
          if (tag) await m.other.call("tags.rename", { id: tag.id, name: "quay" });
        }
        if (what === "collection") {
          const { items } = await m.other.call("items.get", { ids: [m.id] });
          const id = items[0]?.collectionIds[0];
          if (id) await m.other.call("collections.update", { id, name: "Quays" });
        }
      },
      [what, command] as const,
    );
    await expect.poll(() => calls(page, command)).toBeGreaterThan(before);
    await page.evaluate(() => {
      if (window.__inspectorMock) window.__inspectorMock.refuse = null;
    });
    await shows(page);
  });
