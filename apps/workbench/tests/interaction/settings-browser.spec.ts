import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Settings → Browser (board R11-4, w2 and w6): the extension's switch for each browser, in the
// whole app on the mock core, in WebKit and Chromium.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const heading = (page: Page) => settings(page).getByRole("heading", { name: "Browser", level: 1 });
const chrome = (page: Page) =>
  settings(page).getByRole("switch", { name: "Google Chrome, extension" });
const line = (page: Page) => settings(page).locator(".sq-browser-row .sq-settings-row-detail");
const sent = (page: Page) =>
  page.evaluate(() => window.__settingsMock?.sent("extension.setBrowser") ?? -1);
const enabled = (page: Page) =>
  page.evaluate(() => window.__settingsMock?.library.service.browsers[0]?.enabled);

/** The app with Google Chrome alone (the mock's default, off), Settings open on Browser. */
async function open(page: Page, setup?: (names: string[]) => void, names: string[] = []) {
  await openStory(page, "app-settings-in-app--from-general");
  if (setup) await page.evaluate(setup, names);
  await page.evaluate(() => window.__settingsMock?.controls()?.open("browser"));
  await expect(heading(page)).toBeFocused();
}

test("the rail opens Browser between Capture and Agents", async ({ page }) => {
  await openStory(page, "app-settings-in-app--from-general");
  await page.keyboard.press("ControlOrMeta+,");
  const links = settings(page).locator("nav").getByRole("link");
  await expect(links).toHaveText([
    "General",
    "Capture",
    "Browser",
    "Tags",
    "Agents",
    "Activity",
    "About",
  ]);
  await settings(page).getByRole("link", { name: "Browser" }).click();
  await expect(heading(page)).toBeFocused();
  await expect(chrome(page)).not.toBeChecked();
  await expect(line(page)).toHaveText("Off · the extension has never connected from Google Chrome");
});

test("a browser is turned on and off by mouse, shown only once the core agrees", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => window.__settingsMock?.hold("extension.setBrowser"));
  await chrome(page).click();
  await expect(line(page)).toHaveText("Turning on…");
  await expect(chrome(page)).not.toBeChecked();
  await page.evaluate(() => window.__settingsMock?.release("extension.setBrowser"));
  await expect(chrome(page)).toBeChecked();
  await expect(line(page)).toHaveText(
    "No extension found. Add it to this browser, then come back.",
  );
  expect(await enabled(page)).toBe(true);
  await chrome(page).click();
  await expect(chrome(page)).not.toBeChecked();
  await expect(line(page)).toHaveText("Off · the extension has never connected from Google Chrome");
  expect(await enabled(page)).toBe(false);
  expect(await sent(page)).toBe(2);
});

test("a browser is turned on and off by keyboard", async ({ page }) => {
  await open(page);
  await chrome(page).focus();
  await page.keyboard.press("Space");
  await expect(chrome(page)).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(chrome(page)).not.toBeChecked();
  expect(await enabled(page)).toBe(false);
  expect(await sent(page)).toBe(2);
});

test("a double click sends one command, answered fast or slow", async ({ page }) => {
  await open(page);
  await chrome(page).dblclick();
  await expect(chrome(page)).toBeChecked();
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe(1);
  await page.evaluate(() => window.__settingsMock?.hold("extension.setBrowser"));
  await chrome(page).dblclick();
  await page.evaluate(() => window.__settingsMock?.release("extension.setBrowser"));
  await expect(chrome(page)).not.toBeChecked();
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe(2);
  expect(await enabled(page)).toBe(false);
});

test("a refusal leaves the switch as it was and says why", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__settingsMock?.fail("extension.setBrowser", true));
  await chrome(page).click();
  await expect(settings(page).getByRole("alert")).toHaveText(
    /^Could not turn on Google Chrome\. The service did not answer/,
  );
  await expect(chrome(page)).not.toBeChecked();
  await expect(line(page)).toHaveText("Off · the extension has never connected from Google Chrome");
  expect(await enabled(page)).toBe(false);
});

test("from a temporary place the note leads the page and every switch is still", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__useFakeHost = true;
  });
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (!lib) return;
    lib.service.browsers = [
      {
        id: "chrome",
        name: "Google Chrome",
        enabled: true,
        extensionSeenAt: "2026-11-30T09:12:00.000Z",
      },
      { id: "arc", name: "Arc", enabled: false },
    ];
    lib.service.browsersBlocked = "transient_place";
  });
  await expect(settings(page).getByText("Move Squurl to Applications")).toBeVisible();
  await expect(chrome(page)).toBeChecked();
  await expect(chrome(page)).toBeDisabled();
  await expect(settings(page).getByRole("switch", { name: "Arc, extension" })).toBeDisabled();
  await expect(line(page).first()).toHaveText(
    "Cannot connect while Squurl runs from a temporary place",
  );
  await expect(line(page).last()).toHaveText("Off · the extension has never connected from Arc");
  await settings(page).getByRole("button", { name: "Show in Finder" }).dblclick();
  await expect
    .poll(() =>
      page.evaluate(() => (window.__hostMock?.calls ?? []).filter(([k]) => k === "revealApp")),
    )
    .toHaveLength(1);
  expect(await sent(page)).toBe(0);
});

test("the page reads again when the extension connects", async ({ page }) => {
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsers = [{ id: "chrome", name: "Google Chrome", enabled: true }];
  });
  await expect(line(page)).toHaveText(
    "No extension found. Add it to this browser, then come back.",
  );
  await page.evaluate(() => {
    const lib = window.__settingsMock?.library;
    const b = lib?.service.browsers[0];
    if (!lib || !b) return;
    b.extensionSeenAt = new Date().toISOString();
    lib.connect({ kind: "extension", name: "Google Chrome" });
  });
  await expect(line(page)).toHaveText("Extension connected");
});

test("rows follow the core's order and show its names as text", async ({ page }) => {
  // Past the contract's 64 characters (the mock does not hold it) the helper cuts with an ellipsis,
  // and the direction override is cleaned away.
  const cut = "Browser with a very long name with a very long name with a very…";
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (!lib) return;
    lib.service.browsers = [
      { id: "chrome", name: "Google Chrome", enabled: true },
      { id: "edge", name: `<img src=x>${String.fromCharCode(0x202e)}evil`, enabled: false },
      { id: "brave", name: "Brave", enabled: false },
      { id: "arc", name: `Browser ${"with a very long name ".repeat(8)}end`, enabled: false },
    ];
  });
  const names = settings(page).locator(".sq-browser-row .sq-settings-row-title");
  await expect(names).toHaveText(["Google Chrome", "<img src=x>evil", "Brave", cut]);
  await expect(settings(page).locator(".sq-browser-row img")).toHaveCount(0);
  // What a screen reader says for a switch: its role, its name and whether it is on.
  await expect(chrome(page)).toMatchAriaSnapshot(`- switch "Google Chrome, extension" [checked]`);
  await expect(
    settings(page).getByRole("switch", { name: "Brave, extension" }),
  ).toMatchAriaSnapshot(`- switch "Brave, extension"`);
});

test("a held Return turns a browser once", async ({ page }) => {
  await open(page);
  await chrome(page).focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(chrome(page)).toBeChecked();
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(100);
  expect(await sent(page)).toBe(1);
});

test("refused because the app runs from a temporary place: the note comes, focus stays", async ({
  page,
}) => {
  await open(page);
  await chrome(page).focus();
  await page.evaluate(() => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsersBlocked = "transient_place";
  });
  await page.keyboard.press("Space");
  await expect(settings(page).getByRole("alert")).toHaveText(
    /^Could not turn on Google Chrome\. Squurl runs from a place that will vanish\./,
  );
  await expect(settings(page).getByText("Move Squurl to Applications")).toBeVisible();
  await expect(chrome(page)).toBeDisabled();
  await expect(chrome(page)).not.toBeChecked();
  await expect(heading(page)).toBeFocused();
  expect(await enabled(page)).toBe(false);
});

test("refused because the browser is gone: the list empties, focus stays", async ({ page }) => {
  await open(page);
  await chrome(page).focus();
  await page.evaluate(() => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsers = [];
  });
  await page.keyboard.press("Space");
  await expect(settings(page).getByRole("alert")).toHaveText(
    "Could not turn on Google Chrome. That browser is not on this Mac.Dismiss",
  );
  await expect(settings(page).getByText("Browsers on this Mac")).toHaveCount(0);
  await expect(settings(page).getByText("While a browser is off")).toHaveCount(0);
  await expect(lookAgain(page)).toBeVisible();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
});

test("from a temporary place, a browser that never connected keeps its own line", async ({
  page,
}) => {
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (!lib) return;
    lib.service.browsers = [{ id: "chrome", name: "Google Chrome", enabled: true }];
    lib.service.browsersBlocked = "transient_place";
  });
  await expect(chrome(page)).toBeDisabled();
  await expect(line(page)).toHaveText(
    "No extension found. Add it to this browser, then come back.",
  );
});

const lookAgain = (page: Page) => settings(page).getByRole("button", { name: "Look Again" });
const reads = (page: Page) =>
  page.evaluate(() => window.__settingsMock?.sent("extension.browsers") ?? -1);

test("no browser: one panel in place of the list, and a double click on Look again reads once", async ({
  page,
}) => {
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsers = [];
  });
  const panel = settings(page).getByRole("status");
  await expect(
    panel.getByRole("heading", { name: "No browser on this Mac can use the extension" }),
  ).toBeVisible();
  await expect(panel).toContainText(
    "Squurl’s extension works in Google Chrome, Microsoft Edge, Brave, Arc and Chromium. Install one of them, then choose Look Again.",
  );
  await expect(settings(page).getByText("While a browser is off")).toHaveCount(0);
  await expect(settings(page).getByText("Browsers on this Mac")).toHaveCount(0);
  const before = await reads(page);
  await lookAgain(page).dblclick();
  await expect.poll(() => reads(page)).toBe(before + 1);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await reads(page)).toBe(before + 1);
});

test("a held Return on Look again reads once", async ({ page }) => {
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsers = [];
  });
  const before = await reads(page);
  await lookAgain(page).focus();
  await page.keyboard.down("Enter");
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(() => reads(page)).toBe(before + 1);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await reads(page)).toBe(before + 1);
});

test("a browser that appears before Look again replaces the panel with the list", async ({
  page,
}) => {
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsers = [];
  });
  await expect(lookAgain(page)).toBeVisible();
  await page.evaluate(() => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsers = [{ id: "brave", name: "Brave", enabled: false }];
  });
  await lookAgain(page).click();
  await expect(lookAgain(page)).toHaveCount(0);
  await expect(settings(page).getByRole("switch", { name: "Brave, extension" })).toBeVisible();
  await expect(line(page)).toHaveText("Off · the extension has never connected from Brave");
  await expect(settings(page).getByText("While a browser is off")).toBeVisible();
});

test("at 720 the new line wraps, whole, as the row's other text does (looks pass, fault 4)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 800 });
  const long = `Browser ${"with a very long name ".repeat(8)}end`;
  const unbroken = `Browser${"Unbroken".repeat(12)}`;
  await open(
    page,
    (names) => {
      const lib = window.__settingsMock?.library;
      if (lib) {
        lib.service.browsers = [
          { id: "arc", name: names[0] as string, enabled: false },
          { id: "brave", name: names[1] as string, enabled: false },
        ];
      }
    },
    [long, unbroken],
  );
  await expect(line(page)).toHaveCount(2);
  // The names come cleaned (cut short with an ellipsis), in the page's order.
  for (const i of [0, 1]) {
    const it = line(page).nth(i);
    await expect(it).toHaveText(/^Off · the extension has never connected from Browser/);
    const box = await it.evaluate((el) => {
      const row = el.closest("li")?.getBoundingClientRect();
      const sw = el.closest("li")?.querySelector("[role='switch']")?.getBoundingClientRect();
      const own = el.getBoundingClientRect();
      return {
        clipped: el.scrollWidth > el.clientWidth + 1,
        lines: own.height / Number.parseFloat(getComputedStyle(el).lineHeight),
        clear: !!row && !!sw && own.right <= sw.left && sw.right <= row.right,
      };
    });
    expect(box.clipped).toBe(false);
    expect(box.lines).toBeGreaterThan(1.5);
    expect(box.clear).toBe(true);
  }
});

test("Look again is still while its read is on its way, and keeps its label", async ({ page }) => {
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsers = [];
  });
  const before = await reads(page);
  await page.evaluate(() => window.__settingsMock?.hold("extension.browsers"));
  await lookAgain(page).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => reads(page)).toBe(before + 1);
  await page.keyboard.press("Enter");
  await lookAgain(page).click();
  await expect(lookAgain(page)).toBeEnabled();
  await expect(lookAgain(page)).toHaveText("Look Again");
  // Guard: no read may start while one is on its way; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await reads(page)).toBe(before + 1);
  await page.evaluate(() => window.__settingsMock?.release("extension.browsers"));
  await expect(lookAgain(page)).toBeVisible();
  // Answered, it reads again (a clicked button takes no focus in WebKit: focus it again).
  await lookAgain(page).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => reads(page)).toBe(before + 2);
});

test("when the list replaces the panel, focus goes to the page's heading", async ({ page }) => {
  await open(page, () => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsers = [];
  });
  await page.evaluate(() => {
    const lib = window.__settingsMock?.library;
    if (lib) lib.service.browsers = [{ id: "brave", name: "Brave", enabled: false }];
  });
  await lookAgain(page).focus();
  await page.keyboard.press("Enter");
  await expect(settings(page).getByRole("switch", { name: "Brave, extension" })).toBeVisible();
  await expect(heading(page)).toBeFocused();
});

test("a 64-character browser name ends before its switch, cleaned, and its tooltip holds it whole", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 700 });
  await openStory(page, "app-settings--browser-long-name");
  const name = settings(page).locator(".sq-browser-name-text", { hasText: "Ember Browser" });
  await expect(name).toBeVisible();
  const whole = await name.getAttribute("title");
  expect(whole).toBe("Ember Browser Developer Edition with a very long name, 64 chars");
  expect(whole).not.toContain("\u0007");
  const tile = await name.evaluate((el) => ({
    cut: el.scrollWidth > el.clientWidth,
    ellipsis: getComputedStyle(el).textOverflow,
    right: el.getBoundingClientRect().right,
  }));
  expect(tile.ellipsis).toBe("ellipsis");
  // At the narrowest the name is longer than its room: it is cut, not wrapped.
  expect(tile.cut).toBe(true);
  const sw = settings(page).getByRole("switch", {
    name: "Ember Browser Developer Edition with a very long name, 64 chars, extension",
  });
  // It ends before the switch by at least the row's own gap (var(--sq-space-3)).
  const { switchLeft, gap } = await sw.evaluate((el) => ({
    switchLeft: el.getBoundingClientRect().left,
    gap: Number.parseFloat(getComputedStyle(el.closest("li") as Element).columnGap),
  }));
  expect(gap).toBeGreaterThan(0);
  expect(tile.right).toBeLessThanOrEqual(switchLeft - gap + 0.5);
});

test("the way to the extension leads the page until a browser has connected", async ({ page }) => {
  await page.addInitScript(() => {
    window.__useFakeHost = true;
  });
  await open(page);
  const get = settings(page).getByRole("button", { name: "Get the Extension" });
  await expect(get).toBeVisible();
  await get.dblclick();
  await expect
    .poll(() => page.evaluate(() => window.__hostMock?.calls))
    .toEqual([["openExternal", "https://squurl.com/download#chrome"]]);
  await page.evaluate(() => {
    const lib = window.__settingsMock?.library;
    const b = lib?.service.browsers[0];
    if (!lib || !b) return;
    b.extensionSeenAt = new Date().toISOString();
    lib.connect({ kind: "extension", name: "Google Chrome" });
  });
  await expect(get).toHaveCount(0);
});
