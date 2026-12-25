import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// What a picture shows, in a sentence: an agent's, or the person's own over it. It stands in the
// Inspector, is found by a search, and is what a screen reader hears of a picture without a title.

test.use({ viewport: { width: 1440, height: 900 } });

const RISERS = "Risers, issue 12";
const DIAL = "Orsund dial";
const SAID = "A round brown shape on a dark green poster, printed like a woodcut, calm and warm.";

const section = (p: Page) => p.locator(".sq-inspector-description");
const words = (p: Page) => p.locator(".sq-inspector-description-words");
const field = (p: Page) => p.getByRole("textbox", { name: "Description" });
const toast = (p: Page) => p.locator(".sq-toast");
const card = (p: Page, name: string | RegExp) => p.getByRole("option", { name });
const caption = (p: Page, name: string | RegExp) => card(p, name).locator(".sq-card-source");

async function open(page: Page): Promise<void> {
  await openStory(page, "app-pointed--library");
  await page.evaluate(
    async ([risers, dial, said]) => {
      const p = window.__pointed;
      if (!p) throw new Error("no library");
      const descriptions = [
        { id: p.ids[risers as string] as never, words: said as string },
        { id: p.ids[dial as string] as never, words: "A dark dial with an orange hand." },
      ];
      await p.agent.call("descriptions.write", { language: "en", descriptions });
    },
    [RISERS, DIAL, SAID],
  );
}

async function show(page: Page, title: string): Promise<void> {
  await card(page, title).dblclick();
  await expect(page.locator(".sq-morph[data-open]")).toBeVisible();
}

const kept = (page: Page) =>
  page.evaluate(async (title) => {
    const p = window.__pointed;
    if (!p) throw new Error("no library");
    const got = await p.client.call("items.get", { ids: [p.ids[title] as never] });
    return got.items[0]?.description;
  }, RISERS);

const search = (page: Page, text: string) =>
  page.locator(".sq-shell-search .sq-search-input").fill(text);

test("what an agent wrote is changed where it stands, and one Undo brings it back", async ({
  page,
}) => {
  await open(page);
  await show(page, RISERS);
  await expect(words(page)).toHaveText(SAID);
  await expect(words(page)).toHaveAttribute("lang", "en");
  await expect(section(page)).toContainText(/By .*Mock agent.*, \S/);

  await words(page).click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue(SAID);
  await field(page).fill("The  poster of the\nstairs");
  await page.keyboard.press("Enter");
  await expect(words(page)).toHaveText("The poster of the stairs");
  await expect(section(page)).toContainText(/By you, \S/);
  expect(await kept(page)).toMatchObject({ words: "The poster of the stairs", origin: "user" });

  await expect(toast(page)).toContainText("Saved the description");
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(words(page)).toHaveText(SAID);
});

test("Escape leaves the words as they were, and the keys come back to the menu", async ({
  page,
}) => {
  await open(page);
  await show(page, RISERS);
  const more = section(page).getByRole("button", { name: "More" });
  await more.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Edit Description" }).press("Enter");
  await expect(field(page)).toBeFocused();
  await field(page).fill("Something else");
  await page.keyboard.press("Escape");
  await expect(words(page)).toHaveText(SAID);
  await expect(more).toBeFocused();
  // The view it stands in is still open.
  await expect(page.locator(".sq-morph[data-open]")).toBeVisible();
  expect(await kept(page)).toMatchObject({ origin: "agent" });
});

test("removed, there is no section, and the palette writes a new one", async ({ page }) => {
  await open(page);
  await show(page, RISERS);
  await section(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Remove Description" }).click();
  await expect(section(page)).toHaveCount(0);
  await expect(toast(page)).toContainText("Removed the description");

  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Write Description");
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  // Left without a word, it goes again.
  await page.keyboard.press("Enter");
  await expect(section(page)).toHaveCount(0);

  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Write Description");
  await page.keyboard.press("Enter");
  await field(page).fill("Mine");
  await page.keyboard.press("Enter");
  await expect(words(page)).toHaveText("Mine");
});

test("a search finds it, and the card says why under the pointer, not at rest", async ({
  page,
}) => {
  await open(page);
  await search(page, "woodcut");
  await expect(card(page, RISERS)).toHaveAttribute("aria-description", /^Description: “.*woodcut/);
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(caption(page, RISERS)).toHaveCSS("opacity", "0");
  await card(page, RISERS).hover();
  await expect(caption(page, RISERS)).toHaveCSS("opacity", "1");
  await expect(caption(page, RISERS).locator("mark")).toHaveText("woodcut");

  await show(page, RISERS);
  await expect(words(page).locator("mark")).toHaveText("woodcut");
});

test("a picture without a title is heard by its description, and keeps its name on the screen", async ({
  page,
}) => {
  await open(page);
  await expect(card(page, DIAL)).toHaveAttribute(
    "aria-description",
    /A dark dial with an orange hand, described by .Mock agent.$/,
  );
  await page.evaluate(async (title) => {
    const p = window.__pointed;
    if (!p) throw new Error("no library");
    await p.client.call("items.update", { id: p.ids[title] as never, title: null });
  }, DIAL);
  const heard = /^Picture: A dark dial with an orange hand, described by .Mock agent.$/;
  await expect(card(page, heard)).toBeVisible();
  await card(page, heard).dblclick();
  await expect(page.locator(".sq-morph[data-open]")).toHaveAttribute("aria-label", heard);
});

test("the person's own words are heard without whose they are", async ({ page }) => {
  await open(page);
  await page.evaluate(async (title) => {
    const p = window.__pointed;
    if (!p) throw new Error("no library");
    const id = p.ids[title] as never;
    await p.client.call("descriptions.write", { descriptions: [{ id, words: "My first dial." }] });
    await p.client.call("items.update", { id, title: null });
  }, DIAL);
  await expect(
    page.getByRole("option", { name: "Picture: My first dial.", exact: true }),
  ).toBeVisible();
});

test("what agents wrote is taken away at once also when no app is left and agents are off", async ({
  page,
}) => {
  await openStory(page, "app-settings-in-app--paired");
  const settings = page.getByRole("dialog", { name: "Settings" });
  const part = settings.getByRole("region", { name: "Descriptions" });
  const count = () =>
    page.evaluate(async () => {
      const all = await window.__settingsMock?.library
        .connect({ kind: "app", name: "Squurl" })
        .handle({
          v: 1,
          id: "r",
          command: "items.query",
          params: { filter: { description: "written" } },
        } as never);
      return (all as unknown as { result: { total: number } }).result.total;
    });
  await page.keyboard.press("Meta+,");
  await expect(settings).toBeVisible();
  const written = await page.evaluate(() => window.__settingsMock?.describe("Claude Desktop"));
  expect(written).toBeGreaterThan(5);
  await expect(part.getByRole("button", { name: "Remove All…" })).toBeVisible();

  for (const name of ["Claude Desktop", "Cursor"]) {
    await settings.getByRole("button", { name: `More for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Revoke" }).click();
    await expect(settings.getByRole("button", { name: `More for ${name}` })).toHaveCount(0);
  }
  await expect(settings.getByText("No apps yet")).toBeVisible();
  await expect(part.getByRole("button", { name: "Remove All…" })).toBeVisible();
  // There is nobody to ask for more.
  await expect(part).not.toContainText("ask your agent");

  await settings.getByRole("switch", { name: "Allow agents" }).click();
  await expect(settings.getByText("Agents are off")).toBeVisible();
  await part.getByRole("button", { name: "Remove All…" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(part).toHaveCount(0);
  await expect(settings.getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
  expect(await count()).toBe(0);
});
