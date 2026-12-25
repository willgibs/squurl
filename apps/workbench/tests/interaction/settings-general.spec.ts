import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// Settings → General and About, and the card for an app in a temporary place (board R11-4), in
// the whole app on the mock core, in WebKit and Chromium.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const heading = (page: Page, name: string) =>
  settings(page).getByRole("heading", { name, level: 1 });
const toggleKey = (page: Page) => page.keyboard.press("ControlOrMeta+,");
const row = (page: Page, title: string) =>
  settings(page).locator(".sq-settings-row", { hasText: title });
const hostCalls = (page: Page, command: string) =>
  page.evaluate((c) => (window.__hostMock?.calls ?? []).filter(([k]) => k === c), command);
const card = (page: Page) => page.locator(".sq-shell-rail-foot .sq-shell-place");
/** Stops the page's clock (after a jump of 1 s), so that a timer fires only when the test moves it. */
const pause = async (page: Page) => {
  const t0 = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(t0 + 1000);
};
const fakeHost = (page: Page) =>
  page.addInitScript(() => {
    window.__useFakeHost = true;
  });

test("Settings opens on General first, then on the page open last; the menu does too", async ({
  page,
}) => {
  await openStory(page, "app-settings-in-app--from-general");
  await toggleKey(page);
  await expect(heading(page, "General")).toBeFocused();
  await settings(page).getByRole("link", { name: "About" }).click();
  await expect(heading(page, "Squurl")).toBeFocused();
  await toggleKey(page);
  await expect(settings(page)).toBeHidden();
  await toggleKey(page);
  await expect(heading(page, "Squurl")).toBeFocused();
  await toggleKey(page);
  await expect(settings(page)).toBeHidden();
  await page.evaluate(() => window.__settingsMock?.controls()?.open());
  await expect(heading(page, "Squurl")).toBeFocused();
});

test("the rail by keyboard", async ({ page, browserName }) => {
  await openStory(page, "app-settings-in-app--from-general");
  await toggleKey(page);
  await expect(heading(page, "General")).toBeFocused();
  const link = (name: string) => settings(page).getByRole("link", { name });
  await expect(link("General")).toHaveAttribute("aria-current", "page");
  for (const [name, title] of [
    ["About", "Squurl"],
    ["Agents", "Agents"],
    ["Activity", "Activity"],
    ["General", "General"],
  ] as const) {
    await link(name).focus();
    await page.keyboard.press("Enter");
    await expect(heading(page, title)).toBeFocused();
    await expect(link(name)).toHaveAttribute("aria-current", "page");
  }
  // The rail is one stop, on the page that shows, and the arrows go through it.
  const back = tabKey(browserName).replace("Tab", "Shift+Tab");
  await page.keyboard.press(back);
  await expect(link("General")).toBeFocused();
  for (const name of ["Capture", "Browser", "Tags", "Agents", "Activity", "About"]) {
    await page.keyboard.press("ArrowDown");
    await expect(link(name)).toBeFocused();
  }
  await page.keyboard.press(back);
  await expect(settings(page).getByRole("button", { name: "Close Settings" })).toBeFocused();
});

test("Show in Finder shows the library once, and is absent without the host's command", async ({
  page,
}) => {
  await openStory(page, "app-settings-in-app--from-general");
  await toggleKey(page);
  await expect(row(page, "Location")).toContainText("~/Pictures/Squurl/Main.squurllibrary");
  await expect(settings(page).getByRole("button", { name: "Show in Finder" })).toHaveCount(0);

  await fakeHost(page);
  await openStory(page, "app-settings-in-app--from-general");
  await toggleKey(page);
  await settings(page).getByRole("button", { name: "Show in Finder" }).click();
  await expect.poll(() => hostCalls(page, "revealLibrary")).toHaveLength(1);
});

// Round 21 (SG1): the row says "Measuring…" until the size comes, and it comes at once; it
// had shown nothing for the first 10 s, which the first picture of General caught in the real app.
test("the size row says Measuring… until the library has been measured, then the size", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--from-general");
  await page.evaluate(() => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.storage = { displayPath: "~/Pictures/Squurl/Main.squurllibrary" };
  });
  await pause(page);
  await toggleKey(page);
  await page.clock.runFor(100);
  await expect(heading(page, "General")).toBeFocused();
  await expect(row(page, "Size")).toContainText("originals and previews");
  await expect(row(page, "Size").locator(".sq-settings-value")).toHaveText("Measuring…");
  await page.evaluate(() => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.storage = { ...lib.service.storage, bytes: 4_200_000_000 };
  });
  await page.clock.runFor(250);
  await expect(row(page, "Size").locator(".sq-settings-value")).toHaveText("4.2 GB");
});

test("About opens squurl.com through the host", async ({ page }) => {
  await fakeHost(page);
  await openStory(page, "app-settings-in-app--from-general");
  await toggleKey(page);
  await settings(page).getByRole("link", { name: "About" }).click();
  await expect(settings(page)).toContainText("Squurl is free and stays on this Mac");
  await settings(page).getByRole("link", { name: "squurl.com" }).click();
  await expect
    .poll(() => hostCalls(page, "openExternal"))
    .toEqual([["openExternal", "https://squurl.com"]]);
});

test("the card appears and goes with where the app runs from", async ({ page }) => {
  await openStory(page, "app-temporary-place--lasting");
  await expect(page.getByRole("link", { name: "Trash" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  const place = (p: "disk_image" | null) =>
    page.evaluate((v) => {
      window.__placeMock?.setPlace(v);
      window.dispatchEvent(new Event("focus"));
    }, p);
  await place("disk_image");
  await expect(card(page)).toHaveText(
    "Move Squurl to ApplicationsIt is running from a temporary place, so browsers cannot reach it.Show in Finder",
  );
  await card(page).getByRole("button", { name: "Show in Finder" }).click();
  await expect.poll(() => hostCalls(page, "revealApp")).toHaveLength(1);
  await place(null);
  await expect(card(page)).toHaveCount(0);
});

test("a double click and a held Return show the library once each, and open the site once each", async ({
  page,
}) => {
  await fakeHost(page);
  await openStory(page, "app-settings-in-app--from-general");
  await toggleKey(page);
  const show = settings(page).getByRole("button", { name: "Show in Finder" });
  await show.dblclick();
  await expect.poll(() => hostCalls(page, "revealLibrary")).toHaveLength(1);
  await show.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(() => hostCalls(page, "revealLibrary")).toHaveLength(2);
  await settings(page).getByRole("link", { name: "About" }).click();
  const site = settings(page).getByRole("link", { name: "squurl.com" });
  await site.dblclick();
  await expect.poll(() => hostCalls(page, "openExternal")).toHaveLength(1);
  await site.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(() => hostCalls(page, "openExternal")).toHaveLength(2);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await hostCalls(page, "revealLibrary")).toHaveLength(2);
  expect(await hostCalls(page, "openExternal")).toHaveLength(2);
});

test("a control that asks for a page opens it, whatever page was open last", async ({ page }) => {
  // With an app connected, the agents popover leads to the Agents page.
  await openStory(page, "app-agents-at-work--live");
  await page.evaluate(() => {
    window.__agentsMock?.app("Claude Desktop");
  });
  await expect(page.locator("#sq-agents-button")).toHaveAccessibleName(/is connected$/);
  await toggleKey(page);
  await expect(heading(page, "General")).toBeFocused();
  await settings(page).getByRole("link", { name: "About" }).click();
  await expect(heading(page, "Squurl")).toBeFocused();
  await toggleKey(page);
  await expect(settings(page)).toHaveCount(0);
  await page.locator("#sq-agents-button").click();
  await page
    .getByRole("dialog", { name: "Agents" })
    .getByRole("button", { name: "Open Agents Page" })
    .click();
  await expect(heading(page, "Agents")).toBeVisible();
  await expect(settings(page).getByRole("link", { name: "Agents" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("an unknown size is asked for after 0.25, 0.5, 1, 2, 4 and 8 s, then every 10 s, never when closed, and a few times more once known", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--from-general");
  const sent = () => page.evaluate(() => window.__settingsMock?.sent("library.storage") ?? -1);
  const measured = (bytes?: number) =>
    page.evaluate((b) => {
      const lib = window.__settingsMock?.library;
      if (!lib) return;
      const { displayPath } = lib.service.storage;
      lib.service.storage = b === undefined ? { displayPath } : { displayPath, bytes: b };
    }, bytes);
  await measured(undefined);
  await pause(page);
  await toggleKey(page);
  await page.clock.runFor(100);
  await expect(heading(page, "General")).toBeFocused();
  await expect.poll(sent).toBe(1);
  const cadence: [number, number][] = [
    [250, 2],
    [500, 3],
    [1_000, 4],
    [2_000, 5],
    [4_000, 6],
    [8_000, 7],
    [10_000, 8],
    [10_000, 9],
  ];
  for (const [ms, n] of cadence) {
    await page.clock.runFor(ms);
    await expect.poll(sent, `after ${ms} ms more`).toBe(n);
  }
  // About asks once when it opens (for Copy details), never again on a timer.
  await settings(page).getByRole("link", { name: "About" }).click();
  await expect.poll(sent).toBe(10);
  await page.clock.runFor(30_000);
  expect(await sent()).toBe(10);
  // Back on General: asked again at once.
  await settings(page).getByRole("link", { name: "General" }).click();
  await expect.poll(sent).toBe(11);
  // Closed: nothing is asked.
  await toggleKey(page);
  await page.clock.runFor(500);
  await expect(settings(page)).toBeHidden();
  const closed = await sent();
  await page.clock.runFor(30_000);
  expect(await sent()).toBe(closed);
  // Open again, then measured: the size shows at the next ask, and it is asked for until a newer
  // measurement would have ended.
  await toggleKey(page);
  await page.clock.runFor(100);
  await expect.poll(sent).toBe(closed + 1);
  await measured(4_200_000_000);
  await page.clock.runFor(250);
  await expect(row(page, "Size").locator(".sq-settings-value")).toHaveText("4.2 GB");
  expect(await sent()).toBe(closed + 2);
  await page.clock.runFor(60_000);
  expect(await sent()).toBe(closed + 6);
});

test("a library that grew: the size it had shows at once, and the one it has now within a second", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, "app-settings-in-app--from-general");
  // As the service does: an ask is answered with the size last measured, and starts a measurement.
  await page.evaluate(() => {
    const service = window.__settingsMock?.library.service;
    if (!service) return;
    const { displayPath } = service.storage;
    let bytes = 1_300_000;
    let measured: number | undefined;
    Object.defineProperty(service, "storage", {
      get: () => {
        setTimeout(() => {
          measured = bytes;
        }, 100);
        return measured === undefined ? { displayPath } : { displayPath, bytes: measured };
      },
      set: (to: { bytes: number }) => {
        bytes = to.bytes;
      },
    });
  });
  const size = row(page, "Size").locator(".sq-settings-value");
  await pause(page);
  await toggleKey(page);
  await page.clock.runFor(100);
  await expect(size).toHaveText("Measuring…");
  await page.clock.runFor(8_000);
  await expect(size).toHaveText("1.3 MB");
  await toggleKey(page);
  await page.clock.runFor(500);
  await expect(settings(page)).toBeHidden();

  await page.evaluate(() => {
    const service = window.__settingsMock?.library.service;
    if (service) service.storage = { ...service.storage, bytes: 56_300_000 };
  });
  await toggleKey(page);
  await page.clock.runFor(100);
  await expect(size).toHaveText("1.3 MB");
  await page.clock.runFor(900);
  await expect(size).toHaveText("56.3 MB");
});

test("the Size line counts the library and the Inbox as the rail does", async ({ page }) => {
  await openStory(page, "app-settings-in-app--from-general");
  const badge = await page.getByRole("link", { name: /^Inbox/ }).textContent();
  const n = Number((badge ?? "").replace(/\D/g, "") || "0");
  await toggleKey(page);
  await expect(row(page, "Size")).toContainText(
    `, ${n.toLocaleString("en-US")} in the Inbox · originals and previews`,
  );
});

for (const where of ["translocated", "temporary", "disk_image"] as const) {
  test(`the card says the same for a ${where} place, and one focus asks once`, async ({ page }) => {
    await openStory(page, "app-temporary-place--lasting");
    await expect(page.getByRole("link", { name: "Trash" })).toBeVisible();
    const asked = await page.evaluate(() => {
      const lib = window.__placeMock?.library;
      if (!lib) return;
      let info = lib.service.appInfo;
      let n = 0;
      Object.defineProperty(lib.service, "appInfo", {
        configurable: true,
        get: () => {
          n += 1;
          return info;
        },
        set: (v) => {
          info = v;
        },
      });
      (window as unknown as { __asked: () => number }).__asked = () => n;
    });
    void asked;
    await page.evaluate((v) => {
      window.__placeMock?.setPlace(v);
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    }, where);
    await expect(card(page)).toHaveText(
      "Move Squurl to ApplicationsIt is running from a temporary place, so browsers cannot reach it.Show in Finder",
    );
    // Guard: no second question may follow the first; only its absence can be checked.
    await page.waitForTimeout(200);
    expect(
      await page.evaluate(() => (window as unknown as { __asked: () => number }).__asked()),
    ).toBe(1);
    const show = card(page).getByRole("button", { name: "Show in Finder" });
    await expect(show).toHaveAccessibleDescription(
      "Move Squurl to Applications It is running from a temporary place, so browsers cannot reach it.",
    );
    await show.dblclick();
    await expect.poll(() => hostCalls(page, "revealApp")).toHaveLength(1);
    // Guard: a second call would come after the first, so only its absence can be checked.
    await page.waitForTimeout(300);
    expect(await hostCalls(page, "revealApp")).toHaveLength(1);
  });
}

test("when the card goes while its button has focus, focus moves to Hidden", async ({ page }) => {
  await openStory(page, "app-temporary-place--card");
  const show = card(page).getByRole("button", { name: "Show in Finder" });
  await show.focus();
  await page.evaluate(() => {
    window.__placeMock?.setPlace(null);
    window.dispatchEvent(new Event("focus"));
  });
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Hidden" })).toBeFocused();
});
