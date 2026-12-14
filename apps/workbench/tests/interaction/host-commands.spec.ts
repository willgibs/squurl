import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Opening an address, copying and "Show in Finder" where the host has commands for them (the Mac
// app), with a fake host that records each call (src/shell/fakeHost.ts). Without a host the same
// controls behave as before: link-address.spec.ts and settings.spec.ts cover that.

const LINK = "https://studio.example.com/work/harbour-festival-posters";
const PAGE = "https://journal.example.org/2026/11/notes-on-poster-type";

declare global {
  interface Window {
    __opened: string[];
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__useFakeHost = true;
    // A link the page itself opens in a new window would land here: none may.
    window.__opened = [];
    window.addEventListener(
      "click",
      (e) => {
        const a = (e.target as Element | null)?.closest?.("a[target='_blank']");
        if (a && !e.defaultPrevented) window.__opened.push(a.getAttribute("href") ?? "");
      },
      false,
    );
  });
});

const calls = (page: Page) => page.evaluate(() => window.__hostMock?.calls ?? []);
const opened = (page: Page) => page.evaluate(() => window.__opened);
const mock = (page: Page, set: { refuse?: string; hold?: string }) =>
  page.evaluate((s) => {
    const m = window.__hostMock;
    if (!m) return;
    if (s.refuse) m.refuse = s.refuse as typeof m.refuse;
    if (s.hold) m.hold = s.hold as typeof m.hold;
  }, set);
const inspector = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
const toast = (page: Page, text: string) => page.locator(".sq-toast").filter({ hasText: text });

/** A held Return: the first press and two repeats. */
async function holdReturn(page: Page, control: Locator): Promise<void> {
  await control.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
}

test("the address and the found-on site ask the host, once per press", async ({ page }) => {
  await openStory(page, "app-link-address--found-on-a-page");
  const panel = inspector(page);
  const address = panel.getByRole("link", {
    name: "studio.example.com/work/harbour-festival-posters",
  });
  await address.click();
  await panel.getByRole("link", { name: "journal.example.org" }).click();
  expect(await calls(page)).toEqual([
    ["openExternal", LINK],
    ["openExternal", PAGE],
  ]);
  await address.dblclick();
  expect(await calls(page)).toHaveLength(3);
  await holdReturn(page, address);
  expect(await calls(page)).toHaveLength(4);
  const site = panel.getByRole("link", { name: "journal.example.org" });
  await site.dblclick();
  await holdReturn(page, site);
  expect(await calls(page)).toHaveLength(6);
  expect(await opened(page)).toEqual([]);
});

for (const name of ["Open link", "Open page it was found on", "Copy link address"]) {
  test(`"${name}" asks once on a double click or a held Return`, async ({ page }) => {
    await openStory(page, "app-link-address--menu-found-on-a-page");
    await item(page, name).dblclick();
    await expect.poll(() => calls(page)).toHaveLength(1);
    await openStory(page, "app-link-address--menu-found-on-a-page");
    await holdReturn(page, item(page, name));
    await expect.poll(() => calls(page)).toHaveLength(1);
    // Guard: a second call would come after the first, so only its absence can be checked.
    await page.waitForTimeout(200);
    expect(await calls(page)).toHaveLength(1);
    expect(await opened(page)).toEqual([]);
  });
}

test("a refused open or copy says so in a toast", async ({ page }) => {
  await openStory(page, "app-link-address--menu-found-on-a-page");
  await mock(page, { refuse: "openExternal" });
  await item(page, "Open link").click();
  await expect(toast(page, "Could not open the link.")).toBeVisible();
  await mock(page, { refuse: "copyText" });
  await page.getByRole("option").first().click({ button: "right" });
  await item(page, "Copy link address").click();
  await expect(toast(page, "Could not copy.")).toBeVisible();
  expect(await opened(page)).toEqual([]);
});

test("Show in Finder sits under the file name and asks the host once per press", async ({
  page,
}) => {
  await openStory(page, "app-inspector--show-in-finder");
  const panel = inspector(page);
  const reveal = panel.getByRole("button", { name: "Show in Finder" });
  const id = await page.evaluate(() => window.__inspectorMock?.id);
  // In the File row, below the name.
  const file = panel.locator(".sq-shell-details dd").filter({
    has: page.getByRole("button", { name: "Show in Finder" }),
  });
  await expect(file).toContainText("Show in Finder");
  expect(await file.evaluate((dd) => dd.previousElementSibling?.textContent)).toBe("File");

  await mock(page, { hold: "reveal" });
  await reveal.dblclick();
  await holdReturn(page, reveal);
  await page.evaluate(() => window.__hostMock?.release());
  expect(await calls(page)).toEqual([["reveal", id]]);
  await reveal.click();
  expect(await calls(page)).toHaveLength(2);

  await mock(page, { refuse: "reveal" });
  await reveal.click();
  await expect(toast(page, "Could not show the file in Finder.")).toBeVisible();
});

test("no Show in Finder where the host cannot show files", async ({ page }) => {
  await page.addInitScript(() => {
    window.__useFakeHost = false;
  });
  await openStory(page, "app-inspector--image");
  await expect(inspector(page).locator(".sq-shell-details")).toContainText("File");
  await expect(inspector(page).getByRole("button", { name: "Show in Finder" })).toHaveCount(0);
});

test("Connect an app: Copy asks the host; a refusal is said once, in the panel", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--paired");
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Connect an app" }).click();
  const panel = page.getByRole("dialog", { name: "Connect an app" });
  const text = await panel.locator("pre").textContent();
  const copy = panel.getByRole("button", { name: "Copy", exact: true });
  await copy.click();
  await expect(panel.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  expect(await calls(page)).toEqual([["copyText", text]]);
  await page.clock.runFor(2500);
  await mock(page, { refuse: "copyText" });
  await panel.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Could not copy. Select the text above and copy it yourself.",
  );
  // The panel's line says it; no toast says it again.
  expect(await calls(page)).toHaveLength(2);
  await page.clock.runFor(500);
  await expect(toast(page, "Could not copy.")).toHaveCount(0);
});

test("Connect an app: Copy asks once on a double click or a held Return", async ({ page }) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--paired");
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Connect an app" }).click();
  const panel = page.getByRole("dialog", { name: "Connect an app" });
  const copy = panel.getByRole("button", { name: "Copy", exact: true });
  await copy.dblclick();
  expect(await calls(page)).toHaveLength(1);
  await page.clock.runFor(2500);
  await holdReturn(page, panel.getByRole("button", { name: "Copy", exact: true }));
  expect(await calls(page)).toHaveLength(2);
});
