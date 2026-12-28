import { expect, type Locator, type Page, test } from "@playwright/test";
import { still } from "../helpers/press.ts";
import { openStory } from "../helpers/story.ts";

// Settings → Agents in the whole app on the mock core (App/Settings in app), in WebKit and
// Chromium, with real keys and pointer. The mock's registry is the truth checked after each change.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const panel = (page: Page) => page.getByRole("alertdialog", { name: /wants to connect$/ });
const toggleKey = (page: Page) => page.keyboard.press("ControlOrMeta+,");
const list = (page: Page) => page.evaluate(() => window.__settingsMock?.list());
const ask = (page: Page, name: string) => page.evaluate((n) => window.__settingsMock?.ask(n), name);
const group = (page: Page, name: string) => settings(page).getByRole("group", { name });
const mock = (page: Page, op: "hold" | "release", command: string) =>
  page.evaluate(
    ([o, c]) => window.__settingsMock?.[o as "hold" | "release"](c as string),
    [op, command],
  );

async function open(page: Page, story: "fresh" | "paired"): Promise<void> {
  await page.clock.install();
  await openStory(page, `app-settings-in-app--${story}`);
}

test("Cmd+, opens Settings and closes it again; focus returns where it was", async ({ page }) => {
  await open(page, "fresh");
  const search = page.getByRole("searchbox").first();
  await search.focus();
  await toggleKey(page);
  await expect(settings(page)).toBeVisible();
  await expect(settings(page).getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
  await toggleKey(page);
  await expect(settings(page)).toHaveCount(0);
  await expect(search).toBeFocused();
});

test("Escape closes Settings and focus returns where it was", async ({ page }) => {
  await open(page, "fresh");
  const search = page.getByRole("searchbox").first();
  await search.focus();
  await toggleKey(page);
  await expect(settings(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await expect(search).toBeFocused();
});

test("the host's controls open, toggle and close Settings", async ({ page }) => {
  await open(page, "fresh");
  await page.evaluate(() => window.__settingsMock?.controls()?.open());
  await expect(settings(page)).toBeVisible();
  expect(await page.evaluate(() => window.__settingsMock?.controls()?.isOpen())).toBe(true);
  await page.evaluate(() => window.__settingsMock?.controls()?.toggle());
  await expect(settings(page)).toHaveCount(0);
  await page.evaluate(() => window.__settingsMock?.controls()?.toggle());
  await expect(settings(page)).toBeVisible();
  await settings(page).getByRole("button", { name: "Close Settings" }).click();
  await expect(settings(page)).toHaveCount(0);
});

test("off by default; Turn on agents and the switch go through clients.setAccess", async ({
  page,
}) => {
  await open(page, "fresh");
  await toggleKey(page);
  await expect(settings(page).getByText("Agents are off")).toBeVisible();
  await expect(settings(page).getByRole("switch")).toHaveCount(0);
  expect((await list(page))?.agentAccess).toBe(false);
  await settings(page).getByRole("button", { name: "Turn On Agents" }).click();
  const sw = settings(page).getByRole("switch", { name: "Allow agents" });
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await list(page))?.agentAccess).toBe(true);
  await expect(settings(page).getByText("No apps yet")).toBeVisible();
  await sw.click();
  await expect(settings(page).getByText("Agents are off")).toBeVisible();
  await expect.poll(async () => (await list(page))?.agentAccess).toBe(false);
});

test("a refused switch keeps the old state, with an error that stays until dismissed", async ({
  page,
}) => {
  await open(page, "fresh");
  await toggleKey(page);
  await page.evaluate(() => window.__settingsMock?.fail("clients.setAccess", true));
  await settings(page).getByRole("button", { name: "Turn On Agents" }).click();
  const error = settings(page).getByRole("alert");
  await expect(error).toHaveText(/Could not turn on agents\. The service did not answer/);
  await expect(settings(page).getByText("Agents are off")).toBeVisible();
  expect((await list(page))?.agentAccess).toBe(false);
  // Not a toast: it is still there long after any toast would have gone.
  await page.clock.fastForward(30_000);
  await expect(error).toBeVisible();
  await error.getByRole("button", { name: "Dismiss" }).click();
  await expect(settings(page).getByRole("alert")).toHaveCount(0);
});

test("turning agents off shows as pending until the core confirms, however slow", async ({
  page,
}) => {
  await open(page, "paired");
  await toggleKey(page);
  const sw = settings(page).getByRole("switch", { name: "Allow agents" });
  await mock(page, "hold", "clients.setAccess");
  await sw.click();
  await expect(settings(page).getByText("Turning off…")).toBeVisible();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await page.clock.fastForward(10_000);
  // Still on screen as on, because it is still on.
  await expect(sw).toHaveAttribute("aria-checked", "true");
  expect((await list(page))?.agentAccess).toBe(true);
  await sw.click(); // a second press while pending sends nothing
  await mock(page, "release", "clients.setAccess");
  await expect(settings(page).getByText("Agents are off")).toBeVisible();
  expect((await list(page))?.agentAccess).toBe(false);
});

test("a level change and a revoke show as pending, then as confirmed or refused", async ({
  page,
}) => {
  await open(page, "paired");
  await toggleKey(page);
  const access = group(page, "Claude Desktop’s access");
  await mock(page, "hold", "clients.update");
  await access.getByRole("button", { name: "Organize" }).click();
  await expect(settings(page).getByText("Changing to Organize…")).toBeVisible();
  await expect(access.getByRole("button", { name: "Read" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await mock(page, "release", "clients.update");
  await expect(access.getByRole("button", { name: "Organize" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(settings(page).getByText("Changing to Organize…")).toHaveCount(0);
  // A refused revoke: Cursor stays paired, and the error says so until dismissed.
  await page.evaluate(() => window.__settingsMock?.fail("clients.revoke", true));
  await settings(page).getByRole("button", { name: "More for Cursor" }).click();
  await page.getByRole("menuitem", { name: "Revoke" }).click();
  await expect(settings(page).getByRole("alert")).toHaveText(
    /Could not revoke Cursor\. The service did not answer/,
  );
  await expect(group(page, "Cursor’s access")).toBeVisible();
  expect((await list(page))?.clients.find((c) => c.name === "Cursor")?.state).toBe("active");
});

test("focus starts on the heading: a stray Space or Return grants nothing", async ({ page }) => {
  await open(page, "fresh");
  await toggleKey(page);
  const heading = settings(page).getByRole("heading", { name: "Agents", level: 1 });
  await expect(heading).toBeFocused();
  await expect(settings(page).getByText("Agents are off")).toBeVisible();
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await expect(heading).toBeFocused();
  expect((await list(page))?.agentAccess).toBe(false);
  await expect(settings(page).getByText("Agents are off")).toBeVisible();
  // Turning on by a deliberate press (from the keys, so focus is on the button in every engine);
  // once the button goes, focus returns to the heading, not to the switch that took its place.
  await settings(page).getByRole("button", { name: "Turn On Agents" }).focus();
  await page.keyboard.press("Enter");
  const sw = settings(page).getByRole("switch", { name: "Allow agents" });
  await expect(sw).toBeVisible();
  await expect(heading).toBeFocused();
  await page.keyboard.press("Space");
  expect((await list(page))?.agentAccess).toBe(true);
  await expect(sw).toHaveAttribute("aria-checked", "true");
});

test("changing a permission goes through clients.update", async ({ page }) => {
  await open(page, "paired");
  await toggleKey(page);
  const access = group(page, "Claude Desktop’s access");
  await expect(access.getByRole("button", { name: "Read" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await access.getByRole("button", { name: "Organize" }).click();
  await expect(access.getByRole("button", { name: "Organize" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect
    .poll(async () => (await list(page))?.clients.find((c) => c.name === "Claude Desktop")?.scopes)
    .toEqual(["read", "add", "organize", "canvas"]);
  // Cursor is untouched.
  expect((await list(page))?.clients.find((c) => c.name === "Cursor")?.scopes).toEqual(["read"]);
});

test("revoking moves the app to Revoked", async ({ page }) => {
  await open(page, "paired");
  await toggleKey(page);
  await settings(page).getByRole("button", { name: "More for Cursor" }).click();
  await page.getByRole("menuitem", { name: "Revoke" }).click();
  const revoked = settings(page).getByRole("region", { name: "Revoked" });
  await expect(revoked.getByText("Cursor")).toBeVisible();
  await expect(revoked.getByText("It must ask again to reconnect.")).toBeVisible();
  await expect(group(page, "Cursor’s access")).toHaveCount(0);
  await expect
    .poll(async () => (await list(page))?.clients.find((c) => c.name === "Cursor")?.state)
    .toBe("revoked");
  // Settings is still open: the menu closing did not close it.
  await expect(settings(page)).toBeVisible();
});

test("keyboard only: a sensible order, and every action from the keys", async ({
  page,
  browserName,
}) => {
  await open(page, "paired");
  await page.getByRole("searchbox").first().focus();
  await toggleKey(page);
  const heading = settings(page).getByRole("heading", { name: "Agents", level: 1 });
  await expect(heading).toBeFocused();
  const sw = settings(page).getByRole("switch", { name: "Allow agents" });
  const claudeRead = group(page, "Claude Desktop’s access").getByRole("button", { name: "Read" });
  const claudeMore = settings(page).getByRole("button", { name: "More for Claude Desktop" });
  const cursorRead = group(page, "Cursor’s access").getByRole("button", { name: "Read" });
  if (browserName === "chromium") {
    // WebKit (Safari) does not Tab to buttons by default; the order is checked in Chromium.
    await page.keyboard.press("Tab");
    await expect(sw).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(settings(page).getByRole("button", { name: "Connect an App" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(claudeRead).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(claudeMore).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(cursorRead).toBeFocused();
    // Shift+Tab from the heading reaches the rail, one stop on the page that shows, and focus
    // never leaves Settings.
    const row = (name: string) => settings(page).getByRole("link", { name });
    await heading.focus();
    await page.keyboard.press("Shift+Tab");
    await expect(row("Agents")).toBeFocused();
    await page.keyboard.press("End");
    for (const name of ["About", "Activity", "Agents", "Tags", "Browser", "Capture", "General"]) {
      await expect(row(name)).toBeFocused();
      await page.keyboard.press("ArrowUp");
    }
    await page.keyboard.press("Shift+Tab");
    await expect(settings(page).getByRole("button", { name: "Close Settings" })).toBeFocused();
  }
  // Change a level with the arrow keys and Space.
  await claudeRead.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect
    .poll(async () => (await list(page))?.clients.find((c) => c.name === "Claude Desktop")?.scopes)
    .toEqual(["read", "add", "organize", "canvas"]);
  // Revoke from the menu with Return.
  await claudeMore.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Pause Claude Desktop" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Revoke Claude Desktop" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await list(page))?.clients.find((c) => c.name === "Claude Desktop")?.state)
    .toBe("revoked");
  // The switch with Space.
  await sw.focus();
  await page.keyboard.press("Space");
  await expect.poll(async () => (await list(page))?.agentAccess).toBe(false);
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
});

test("keys pressed in Settings never reach the library behind it", async ({ page }) => {
  await open(page, "paired");
  const first = page.getByRole("option").first();
  await first.click();
  // The selection exists before Settings opens, so its survival below means something.
  await expect(
    page.getByRole("toolbar", { name: "Selection" }).getByText("1 selected"),
  ).toBeVisible();
  await toggleKey(page);
  await expect(settings(page)).toBeVisible();
  await page.keyboard.press("Delete");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+2");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Delete");
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await expect(page.getByText(/^Moved /)).toHaveCount(0);
  await expect(
    page.getByRole("toolbar", { name: "Selection" }).getByText("1 selected"),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__squurlShell?.grid?.controller.total)).toBe(24);
});

test("Cmd+, and the host's controls do nothing while the pairing panel is open", async ({
  page,
}) => {
  await open(page, "fresh");
  await ask(page, "Claude Desktop");
  await expect(panel(page)).toBeVisible();
  await toggleKey(page);
  await page.evaluate(() => window.__settingsMock?.controls()?.open());
  await expect(settings(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await toggleKey(page);
  await expect(settings(page)).toBeVisible();
});

test("an open menu closes when Settings opens, and one in Settings when the pairing panel does", async ({
  page,
}) => {
  await open(page, "paired");
  const menus = page.locator("[role='menu']");
  // A card's context menu, on the library's layer: Settings takes it away rather than leave it
  // floating over Settings.
  await page.getByRole("option").first().click({ button: "right" });
  await expect(page.locator(".sq-layer-popup [role='menu']")).toHaveCount(1);
  await toggleKey(page);
  await expect(settings(page)).toBeVisible();
  await expect(menus).toHaveCount(0);
  // A menu opened in Settings sits over it (an item takes the pointer), under the consent
  // panel, and closes as that panel comes up.
  await settings(page)
    .getByRole("button", { name: /^More for / })
    .first()
    .click();
  await expect(page.locator(".sq-layer-modal-popup [role='menu']")).toHaveCount(1);
  await menus.getByRole("menuitem").first().hover();
  await ask(page, "Zed");
  await expect(panel(page)).toBeVisible();
  await expect(menus).toHaveCount(0);
  await expect(page.locator(".sq-settings")).toHaveCount(1);
});

test("the pairing panel appears above Settings, and Escape closes only the panel", async ({
  page,
}) => {
  await open(page, "paired");
  await toggleKey(page);
  await expect(settings(page)).toBeVisible();
  await ask(page, "Cursor Nightly");
  await expect(panel(page)).toBeVisible();
  // The panel is on top: the point at its centre belongs to it.
  const box = await panel(page).boundingBox();
  if (!box) throw new Error("no panel");
  const onTop = await page.evaluate(
    ({ x, y }) => !!document.elementFromPoint(x, y)?.closest("[role='alertdialog']"),
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  expect(onTop).toBe(true);
  // Cmd+, does not close Settings under the panel.
  // (The panel hides everything else from assistive technology, so look for it by class.)
  await toggleKey(page);
  await expect(page.locator(".sq-settings")).toBeAttached();
  // The panel takes keys once focus is inside it (see the next test).
  await expect(panel(page).getByRole("radio", { name: "Read" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(settings(page)).toBeVisible();
  // The request now waits in Settings. Settings cannot answer it: its one action brings the
  // pairing panel back, with everything the panel does.
  const waiting = settings(page).getByRole("region", { name: "Waiting for you" });
  await expect(waiting.getByText("Cursor Nightly is asking to connect")).toBeVisible();
  await expect(waiting.getByRole("button", { name: /allow/i })).toHaveCount(0);
  await expect(waiting.getByRole("button", { name: "Read" })).toHaveCount(0);
  const t0 = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(t0 + 1000);
  // From the keys, so focus is on the button in every engine (WebKit does not focus on click).
  await waiting.getByRole("button", { name: "Review Request from Cursor Nightly" }).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeAttached();
  await page.clock.runFor(100);
  await expect(panel(page).getByText("/usr/local/bin/cursor-nightly").first()).toBeAttached();
  const read = panel(page).getByRole("radio", { name: "Read" });
  await expect(read).toBeFocused();
  await expect(read).toHaveAttribute("aria-checked", "true");
  // Armed only after 500 ms: an early press answers nothing.
  const allow = panel(page).getByRole("button", { name: "Allow", exact: true });
  await allow.click({ force: true });
  await expect(panel(page)).toBeAttached();
  expect((await list(page))?.pending).toEqual(["Cursor Nightly"]);
  await page.clock.runFor(500);
  await page.clock.resume();
  await panel(page).getByRole("radio", { name: "Add" }).click();
  await allow.click();
  await expect(panel(page)).toHaveCount(0);
  await expect(waiting).toHaveCount(0);
  await expect
    .poll(async () => (await list(page))?.clients.find((c) => c.name === "Cursor Nightly")?.scopes)
    .toEqual(["read", "add"]);
  await expect(group(page, "Cursor Nightly’s access")).toBeVisible();
  // The button that opened the panel is gone; focus is back on Settings' heading.
  await expect(settings(page).getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
});

test("Escape from a reviewed request returns focus to its Review button", async ({ page }) => {
  await open(page, "paired");
  await toggleKey(page);
  await ask(page, "Kestrel");
  await expect(panel(page)).toBeVisible();
  // Focus moves into the panel a frame or two after it appears; an Escape before then is covered
  // by "Escape reaches the pairing panel in the frame it appears". Here focus must be inside, so
  // that focus can be checked coming back to Review.
  await expect(panel(page).getByRole("radio", { name: "Read" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  const review = settings(page).getByRole("button", { name: "Review Request from Kestrel" });
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  // Focus moves to the chosen level (never Allow) before the panel takes keys.
  await expect(panel(page).getByRole("radio", { name: "Read" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(review).toBeFocused();
  expect((await list(page))?.pending).toEqual(["Kestrel"]);
});

test("Escape reaches the pairing panel in the frame it appears, wherever focus still is", async ({
  page,
}) => {
  await open(page, "paired");
  await toggleKey(page);
  await expect(settings(page).getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
  // Press Escape in the very task the panel is added: focus is still on Settings' heading.
  await page.evaluate(() => {
    const seen = new MutationObserver(() => {
      if (!document.querySelector(".sq-pairing")) return;
      seen.disconnect();
      const at = document.activeElement ?? document.body;
      (window as { __escapeAt?: string }).__escapeAt = at.tagName;
      at.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    seen.observe(document.body, { childList: true, subtree: true });
  });
  await ask(page, "Kestrel");
  await expect
    .poll(() => page.evaluate(() => (window as { __escapeAt?: string }).__escapeAt))
    .toBe("H1");
  await expect(panel(page)).toHaveCount(0);
  // Escape dismisses, it never answers: Settings stays, and the request waits there.
  await expect(settings(page)).toBeVisible();
  const waiting = settings(page).getByRole("region", { name: "Waiting for you" });
  await expect(waiting.getByRole("button", { name: "Review Request from Kestrel" })).toBeVisible();
  expect((await list(page))?.pending).toEqual(["Kestrel"]);
});

test("a re-read in flight when Escape is pressed never brings the panel back", async ({ page }) => {
  await open(page, "paired");
  await toggleKey(page);
  await ask(page, "Kestrel");
  await expect(panel(page).getByRole("radio", { name: "Read" })).toBeFocused();
  await mock(page, "hold", "clients.list");
  // A presence event starts a re-read of the pending list, which the mock holds.
  await page.evaluate(() =>
    window.__settingsMock?.library.connect({ kind: "agent", name: "Story agent" }).close(),
  );
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await mock(page, "release", "clients.list");
  await page.clock.runFor(5000); // the panel's 2 s re-reads, had it stayed
  await expect(
    settings(page).getByRole("button", { name: "Review Request from Kestrel" }),
  ).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  expect((await list(page))?.pending).toEqual(["Kestrel"]);
});

test("allowed in the pairing panel, the app appears in Settings behind it", async ({ page }) => {
  await open(page, "paired");
  await toggleKey(page);
  await ask(page, "Kestrel");
  await expect(panel(page)).toBeVisible();
  await page.clock.fastForward(600); // the panel's arming
  await panel(page).getByRole("button", { name: "Allow", exact: true }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(group(page, "Kestrel’s access")).toBeVisible();
  await expect(settings(page)).toBeVisible();
});

test("hostile names are plain text and never break the layout", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, "app-settings--hostile-names");
  const s = settings(page);
  await expect(s.getByRole("region", { name: "Paired apps" })).toBeVisible();
  await expect(s.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
  const names = await s.locator(".sq-agents-name").allTextContents();
  for (const n of names) {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: asserting they are gone.
    expect(n).not.toMatch(/[\u0000-\u001F\u202A-\u202E\u2066-\u2069\u200B]/u);
    expect(Array.from(n).length).toBeLessThanOrEqual(80);
  }
  expect(names).toContain("Unnamed app");
  // Every row keeps its controls inside the panel, however long the name.
  const panelBox = await s.locator(".sq-agents-list").first().boundingBox();
  const more = s.getByRole("button", { name: /^More for / });
  for (const b of await more.all()) {
    const box = await b.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
      (panelBox?.x ?? 0) + (panelBox?.width ?? 0),
    );
  }
});

// Round 8 (boards R8-1 B, R8-2 A, R8-5 A): one app paused on its own, Remove on a revoked row,
// and the list of paired apps that cannot be read.

const service = (page: Page, set: { agentsPaused?: boolean; registryUnavailable?: boolean }) =>
  page.evaluate((s) => {
    const svc = window.__settingsMock?.library.service;
    if (!svc) return;
    if (s.agentsPaused !== undefined) svc.agentsPaused = s.agentsPaused;
    if (s.registryUnavailable !== undefined) svc.registryUnavailable = s.registryUnavailable;
  }, set);
const cursor = async (page: Page) => (await list(page))?.clients.find((c) => c.name === "Cursor");

test("pause one app from its menu and resume it from its row, by mouse", async ({ page }) => {
  await open(page, "paired");
  await toggleKey(page);
  const s = settings(page);
  await s.getByRole("button", { name: "More for Cursor" }).click();
  await page.getByRole("menuitem", { name: "Pause Cursor" }).click();
  await expect(s.getByText("Paused by you · Read when resumed")).toBeVisible();
  await expect(group(page, "Cursor’s access")).toHaveCount(0);
  expect((await cursor(page))?.paused).toBe(true);
  await s.getByRole("button", { name: "More for Cursor" }).click();
  await expect(page.getByRole("menuitem", { name: "Pause Cursor" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Revoke Cursor" })).toBeVisible();
  // Escape is the menu's once focus is in it; sent before, it goes to Settings and closes that.
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest("[role='menu']")))
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(s).toBeVisible();
  // The menu leaves with its own motion; a click sent while it is leaving can land on it.
  await expect(page.getByRole("menu")).toHaveCount(0);
  await s.getByRole("button", { name: "Resume Cursor" }).click();
  await expect(group(page, "Cursor’s access")).toBeVisible();
  await expect.poll(async () => (await cursor(page))?.paused).toBeFalsy();
});

test("pause and resume one app by keyboard; pending until the core agrees", async ({ page }) => {
  await open(page, "paired");
  await toggleKey(page);
  const s = settings(page);
  await s.getByRole("button", { name: "More for Cursor" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Pause Cursor" })).toBeFocused();
  await mock(page, "hold", "clients.setPaused");
  await page.keyboard.press("Enter");
  await expect(s.getByText("Pausing…")).toBeVisible();
  expect((await cursor(page))?.paused).toBeFalsy();
  await mock(page, "release", "clients.setPaused");
  await expect(s.getByText("Paused by you · Read when resumed")).toBeVisible();
  // WebKit does not Tab to buttons by default, so focus is put on Resume.
  await s.getByRole("button", { name: "Resume Cursor" }).focus();
  await page.keyboard.press("Enter");
  await expect(group(page, "Cursor’s access")).toBeVisible();
  await expect.poll(async () => (await cursor(page))?.paused).toBeFalsy();
});

test("Resume all lifts only the global pause; an app paused on its own stays paused", async ({
  page,
}) => {
  await open(page, "paired");
  await toggleKey(page);
  const s = settings(page);
  await s.getByRole("button", { name: "More for Cursor" }).click();
  await page.getByRole("menuitem", { name: "Pause Cursor" }).click();
  await expect(s.getByText("Paused by you · Read when resumed")).toBeVisible();
  await service(page, { agentsPaused: true });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(s.getByText("Paused by you · stays paused after Resume All")).toBeVisible();
  await expect(s.getByText("Paused", { exact: true })).toBeVisible();
  // While none can ask, the page does not say that one can.
  await expect(s.getByText("An app can ask what you have selected")).toHaveCount(0);
  await s.getByRole("button", { name: "Resume All" }).click();
  await expect(s.getByText("All agents are paused")).toHaveCount(0);
  await expect(s.getByText("An app can ask what you have selected")).toBeVisible();
  await expect(s.getByText("Paused by you · Read when resumed")).toBeVisible();
  await expect(s.getByRole("button", { name: "Resume Cursor" })).toBeVisible();
  const l = await list(page);
  expect(l?.agentsPaused).toBe(false);
  expect(l?.clients.find((c) => c.name === "Cursor")?.paused).toBe(true);
});

test("Remove asks first: Cancel is the default, Escape cancels; then a toast", async ({ page }) => {
  await open(page, "paired");
  await toggleKey(page);
  const s = settings(page);
  await s.getByRole("button", { name: "More for Cursor" }).click();
  await page.getByRole("menuitem", { name: "Revoke Cursor" }).click();
  const remove = s.getByRole("button", { name: "Remove Cursor" });
  await expect(remove).toBeVisible();
  const confirm = page.getByRole("dialog", { name: "Remove Cursor?" });
  // Escape cancels, and only the confirmation closes.
  await remove.click();
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(confirm.getByText("This cannot be undone.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(s).toBeVisible();
  // Return on the default button cancels.
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirm).toHaveCount(0);
  expect((await cursor(page))?.state).toBe("revoked");
  // Return on Remove removes.
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await confirm.getByRole("button", { name: "Remove" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Removed Cursor")).toBeVisible();
  await expect(s.getByRole("heading", { name: "Revoked" })).toHaveCount(0);
  await expect(s.getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
  await expect.poll(async () => await cursor(page)).toBeUndefined();
});

test("an unreadable list: one panel, the switch disabled; Reset asks, then agents are off", async ({
  page,
}) => {
  await open(page, "paired");
  await service(page, { registryUnavailable: true });
  await toggleKey(page);
  const s = settings(page);
  await expect(s.getByText("Squurl cannot read its list of paired apps")).toBeVisible();
  await expect(s.getByRole("switch", { name: "Allow agents" })).toBeDisabled();
  await expect(s.getByText("Cannot be turned on right now")).toBeVisible();
  await expect(s.getByRole("heading", { name: "No agent can ever" })).toBeVisible();
  await s.getByRole("button", { name: "Try Again" }).click();
  await expect(s.getByText("Squurl cannot read its list of paired apps")).toBeVisible();
  const reset = s.getByRole("button", { name: "Reset Paired Apps…" });
  const confirm = page.getByRole("dialog", { name: "Reset paired apps?" });
  await reset.click();
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(s).toBeVisible();
  await reset.focus();
  await page.keyboard.press("Enter");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirm).toHaveCount(0);
  await expect(s.getByText("Squurl cannot read its list of paired apps")).toBeVisible();
  await reset.click();
  await confirm.getByRole("button", { name: "Reset" }).click();
  await expect(s.getByText("Agents are off")).toBeVisible();
  await expect(s.getByRole("button", { name: "Turn On Agents" })).toBeVisible();
  await expect(s.getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
  const l = await list(page);
  expect(l?.agentAccess).toBe(false);
  expect(l?.clients).toHaveLength(0);
});

// Review: the two actions that cannot be undone send exactly one command, a refusal leaves a
// plain notice and the list as it was, and a record that changes elsewhere closes its question.

/** Removes Cursor's record behind the page's back, then has the page re-read the list. */
const removeElsewhere = (page: Page) =>
  page.evaluate(() => {
    const m = window.__settingsMock;
    const svc = m?.library.service as unknown as {
      records: Map<string, { id: string; name: string }>;
    };
    const row = [...(svc?.records.values() ?? [])].find((r) => r.name === "Cursor");
    if (row) svc.records.delete(row.id);
    m?.library.connect({ kind: "agent", name: "Story agent" }).close();
  });

async function revokeCursor(page: Page): Promise<void> {
  await open(page, "paired");
  await toggleKey(page);
  await settings(page).getByRole("button", { name: "More for Cursor" }).click();
  await page.getByRole("menuitem", { name: "Revoke Cursor" }).click();
  await expect(settings(page).getByRole("button", { name: "Remove Cursor" })).toBeVisible();
}

test("a double click or a held Return on Remove removes once, with one toast", async ({ page }) => {
  await revokeCursor(page);
  const confirm = page.getByRole("dialog", { name: "Remove Cursor?" });
  await mock(page, "hold", "clients.remove");
  await settings(page).getByRole("button", { name: "Remove Cursor" }).click();
  await confirm.getByRole("button", { name: "Remove" }).dblclick();
  await expect(confirm).toHaveCount(0);
  await expect(settings(page).getByText("Removing…")).toBeVisible();
  await mock(page, "release", "clients.remove");
  await expect(page.getByText("Removed Cursor")).toHaveCount(1);
  await expect.poll(async () => await cursor(page)).toBeUndefined();
});

test("a refused Remove leaves the row and one notice that stays", async ({ page }) => {
  await revokeCursor(page);
  await page.evaluate(() => window.__settingsMock?.fail("clients.remove", true));
  await settings(page).getByRole("button", { name: "Remove Cursor" }).click();
  const confirm = page.getByRole("dialog", { name: "Remove Cursor?" });
  await confirm.getByRole("button", { name: "Remove" }).focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(settings(page).getByRole("alert")).toHaveCount(1);
  await expect(settings(page).getByRole("alert")).toHaveText(/Could not remove Cursor\./);
  await expect(settings(page).getByRole("button", { name: "Remove Cursor" })).toBeVisible();
  await expect(settings(page).getByText("It must ask again to reconnect.")).toBeVisible();
  await expect(page.getByText("Removed Cursor")).toHaveCount(0);
  expect((await cursor(page))?.state).toBe("revoked");
});

test("Cancel returns focus to the row's Remove", async ({ page }) => {
  await revokeCursor(page);
  const remove = settings(page).getByRole("button", { name: "Remove Cursor" });
  await remove.click();
  await page
    .getByRole("dialog", { name: "Remove Cursor?" })
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect(remove).toBeFocused();
});

test("a record removed elsewhere closes its question for good; focus goes to the heading", async ({
  page,
}) => {
  await revokeCursor(page);
  const confirm = page.getByRole("dialog", { name: "Remove Cursor?" });
  await settings(page).getByRole("button", { name: "Remove Cursor" }).click();
  await expect(confirm).toBeVisible();
  await removeElsewhere(page);
  await expect(settings(page).getByRole("heading", { name: "Revoked" })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: /^Remove / })).toHaveCount(0);
  await expect(settings(page).getByRole("heading", { name: "Agents", level: 1 })).toBeFocused();
  // Revoked again later, the same app does not bring the old question back by itself.
  await settings(page).getByRole("button", { name: "More for Claude Desktop" }).click();
  await page.getByRole("menuitem", { name: "Revoke Claude Desktop" }).click();
  await expect(settings(page).getByRole("button", { name: "Remove Claude Desktop" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: /^Remove / })).toHaveCount(0);
});

test("a double click on Reset sends one reset: a refusal leaves one notice and the panel", async ({
  page,
}) => {
  await open(page, "paired");
  await service(page, { registryUnavailable: true });
  await toggleKey(page);
  const s = settings(page);
  await page.evaluate(() => window.__settingsMock?.fail("clients.resetRegistry", true));
  await s.getByRole("button", { name: "Reset Paired Apps…" }).click();
  await page
    .getByRole("dialog", { name: "Reset paired apps?" })
    .getByRole("button", { name: "Reset" })
    .dblclick();
  await expect(s.getByRole("alert")).toHaveCount(1);
  await expect(s.getByRole("alert")).toHaveText(/Could not reset paired apps\./);
  await expect(s.getByText("Squurl cannot read its list of paired apps")).toBeVisible();
  await expect(s.getByRole("switch", { name: "Allow agents" })).toBeDisabled();
});

test("Reset cancels a waiting request everywhere, the pairing panel included", async ({ page }) => {
  await open(page, "paired");
  await ask(page, "Waiting agent");
  await service(page, { registryUnavailable: true });
  await expect(panel(page)).toBeVisible();
  await toggleKey(page);
  await expect(settings(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await toggleKey(page);
  const s = settings(page);
  await s.getByRole("button", { name: "Reset Paired Apps…" }).click();
  await page
    .getByRole("dialog", { name: "Reset paired apps?" })
    .getByRole("button", { name: "Reset" })
    .click();
  await expect(s.getByText("Agents are off")).toBeVisible();
  expect((await list(page))?.pending).toEqual([]);
  await expect(panel(page)).toHaveCount(0);
  await expect(s.getByText("Waiting agent")).toHaveCount(0);
});

test("Try again shows the lists once the list can be read again", async ({ page }) => {
  await open(page, "paired");
  await service(page, { registryUnavailable: true });
  await toggleKey(page);
  const s = settings(page);
  await expect(s.getByText("Squurl cannot read its list of paired apps")).toBeVisible();
  await service(page, { registryUnavailable: false });
  await s.getByRole("button", { name: "Try Again" }).click();
  await expect(s.getByText("Squurl cannot read its list of paired apps")).toHaveCount(0);
  await expect(group(page, "Cursor’s access")).toBeVisible();
  await expect(s.getByRole("switch", { name: "Allow agents" })).toBeEnabled();
});

test("a reset from elsewhere closes an open pairing panel", async ({ page }) => {
  await open(page, "paired");
  await ask(page, "Waiting agent");
  await expect(panel(page)).toBeVisible();
  await page.evaluate(() => {
    const svc = window.__settingsMock?.library.service as unknown as {
      handlers: Record<string, () => unknown>;
    };
    svc.handlers["clients.resetRegistry"]?.();
  });
  await expect(panel(page)).toHaveCount(0);
  expect((await list(page))?.pending).toEqual([]);
});

// Connect an app (R8-3 B). Copy goes through the app's copy helper (shell/clipboard.ts): the
// page's `navigator.clipboard` is replaced before the app loads by a recorder or a refusal, and the
// older copy command the helper falls back to is recorded (or refused) too.
const connectPanel = (page: Page) => page.getByRole("dialog", { name: "Connect an App" });
const segment = (page: Page, name: string) => connectPanel(page).getByRole("button", { name });
const copied = (page: Page) =>
  page.evaluate(() => (window as { __copied?: string[] }).__copied ?? []);

/** Stops the page's clock a moment ahead (it may not be set back while the page's time runs on). */
async function pauseAhead(page: Page): Promise<void> {
  const t0 = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(t0 + 5000);
}

// WebKit's pointer actions never find a control stable once the page's clipboard is replaced, so
// these tests press controls from the keyboard (as a person using only the keys would).
const press = async (control: Locator) => {
  await control.focus();
  await control.press("Enter");
};

/** `records`: the clipboard takes the text. `refuses`: it refuses, the older command works.
 * `refuses-all`: both refuse. Call before `open`. */
async function recordClipboard(
  page: Page,
  mode: "records" | "refuses" | "refuses-all" = "records",
): Promise<void> {
  await page.addInitScript((m) => {
    const w = window as { __copied?: string[]; __copyEvents?: string[] };
    w.__copied = [];
    w.__copyEvents = [];
    document.addEventListener("copy", () => {
      const at = document.activeElement;
      w.__copyEvents?.push(at instanceof HTMLTextAreaElement ? at.value : "");
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (m !== "records")
            throw new DOMException("Write permission denied.", "NotAllowedError");
          w.__copied?.push(text);
        },
      },
    });
    if (m === "refuses-all") document.execCommand = () => false;
  }, mode);
}
const copyEvents = (page: Page) =>
  page.evaluate(() => (window as { __copyEvents?: string[] }).__copyEvents ?? []);

test("Connect an app: pick an app by keyboard, copy the core's text exactly, Copied for 2 s", async ({
  page,
}) => {
  await recordClipboard(page);
  await open(page, "paired");
  await toggleKey(page);
  const opener = settings(page).getByRole("button", { name: "Connect an App" });
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(connectPanel(page)).toBeVisible();
  await expect(segment(page, "Claude Desktop")).toBeFocused();
  await expect(segment(page, "Claude Desktop")).toHaveAttribute("aria-pressed", "true");
  const code = connectPanel(page).locator("pre");
  const desktop = await page.evaluate(() => window.__settingsMock?.setupText("claude_desktop"));
  await expect(code).toHaveText(desktop ?? "?");
  await expect(connectPanel(page)).toContainText("claude_desktop_config.json");
  // The segmented control by keyboard: an arrow moves, Space picks.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(segment(page, "Claude Code")).toHaveAttribute("aria-pressed", "true");
  const command = await page.evaluate(() => window.__settingsMock?.setupText("claude_code"));
  await expect(code).toHaveText(command ?? "?");
  await expect(connectPanel(page)).toContainText("Run this once in Terminal.");
  const copy = connectPanel(page).getByRole("button", { name: "Copy", exact: true });
  // The two seconds are the page's clock's alone: it stops here, so a busy machine's own time
  // never shortens them.
  await pauseAhead(page);
  await press(copy);
  const done = connectPanel(page).getByRole("button", { name: "Copied", exact: true });
  await expect(done).toBeVisible();
  await expect(connectPanel(page).getByRole("status")).toHaveText(
    "Now run it. Claude Code then asks to connect.",
  );
  expect(await copied(page)).toEqual([command]);
  // Copied for 2 s, then Copy again.
  await page.clock.runFor(1900);
  await expect(done).toBeVisible();
  await page.clock.runFor(200);
  await expect(copy).toBeVisible();
  await expect(connectPanel(page).getByRole("status")).toHaveText("");
  await page.clock.resume();
  // Escape closes only the panel; focus goes back to the button that opened it.
  await page.keyboard.press("Escape");
  await expect(connectPanel(page)).toHaveCount(0);
  await expect(settings(page)).toBeVisible();
  await expect(opener).toBeFocused();
  // Done closes it too, with focus back on the button.
  await press(opener);
  await expect(connectPanel(page)).toBeVisible();
  await press(connectPanel(page).getByRole("button", { name: "Done" }));
  await expect(connectPanel(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("Connect an app from the empty state; focus is kept in the panel and comes back", async ({
  page,
}) => {
  await recordClipboard(page);
  await open(page, "fresh");
  await toggleKey(page);
  await press(settings(page).getByRole("button", { name: "Turn On Agents" }));
  const empty = settings(page).getByRole("region", { name: "Paired apps" });
  await expect(empty).toContainText(
    "Connect an app, and it asks you here before it can do anything.",
  );
  const opener = empty.getByRole("button", { name: "Connect an App" });
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(segment(page, "Claude Desktop")).toBeFocused();
  // Tab goes round inside the panel, never out to Settings behind it.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    // Base UI's focus guards hand focus back in a moment later.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const a = document.activeElement;
          return a?.closest(".sq-connect") ? "inside" : (a?.outerHTML.slice(0, 120) ?? "none");
        }),
      )
      .toBe("inside");
  }
  await page.keyboard.press("Escape");
  await expect(connectPanel(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("Connect an app: a refused read and a refused copy each say so; the text stays", async ({
  page,
}) => {
  await recordClipboard(page, "refuses-all");
  await open(page, "paired");
  await toggleKey(page);
  await page.evaluate(() => window.__settingsMock?.fail("clients.setupText", true));
  await press(settings(page).getByRole("button", { name: "Connect an App" }));
  await expect(connectPanel(page).getByRole("alert")).toHaveText(
    "Could not get the text for Claude Desktop. The service did not answer",
  );
  await page.evaluate(() => window.__settingsMock?.fail("clients.setupText", false));
  await press(segment(page, "Cursor"));
  const text = await page.evaluate(() => window.__settingsMock?.setupText("cursor"));
  await expect(connectPanel(page).locator("pre")).toHaveText(text ?? "?");
  // Pressed twice: one refusal, said once.
  const copy = connectPanel(page).getByRole("button", { name: "Copy", exact: true });
  await press(copy);
  await page.keyboard.press("Enter");
  await expect(connectPanel(page).getByRole("alert")).toHaveText(
    "Could not copy. Select the text above and copy it yourself.",
  );
  await expect(connectPanel(page).locator("pre")).toHaveText(text ?? "?");
  await expect(connectPanel(page).getByRole("button", { name: "Copy", exact: true })).toBeVisible();
});

test("Connect an app: refused by the clipboard, Copy uses the older command; focus stays", async ({
  page,
}) => {
  await recordClipboard(page, "refuses");
  await open(page, "paired");
  await toggleKey(page);
  await press(settings(page).getByRole("button", { name: "Connect an App" }));
  const text = await page.evaluate(() => window.__settingsMock?.setupText("claude_desktop"));
  await expect(connectPanel(page).locator("pre")).toHaveText(text ?? "?");
  const copy = connectPanel(page).getByRole("button", { name: "Copy", exact: true });
  await press(copy);
  await expect(
    connectPanel(page).getByRole("button", { name: "Copied", exact: true }),
  ).toBeFocused();
  expect(await copyEvents(page)).toEqual([text]);
  expect(await page.evaluate(() => document.querySelectorAll("textarea").length)).toBe(0);
  await expect(connectPanel(page).getByRole("alert")).toHaveCount(0);
});

test("Connect an app: a double click or a held Return copies once; a held Return on Done closes once", async ({
  page,
}) => {
  await recordClipboard(page);
  await open(page, "paired");
  await toggleKey(page);
  const opener = settings(page).getByRole("button", { name: "Connect an App" });
  await press(opener);
  const text = await page.evaluate(() => window.__settingsMock?.setupText("claude_desktop"));
  await expect(connectPanel(page).locator("pre")).toHaveText(text ?? "?");
  await connectPanel(page).getByRole("button", { name: "Copy", exact: true }).dblclick();
  await expect(
    connectPanel(page).getByRole("button", { name: "Copied", exact: true }),
  ).toBeVisible();
  expect(await copied(page)).toEqual([text]);
  await page.clock.runFor(2100);
  const copy = connectPanel(page).getByRole("button", { name: "Copy", exact: true });
  await copy.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(
    connectPanel(page).getByRole("button", { name: "Copied", exact: true }),
  ).toBeVisible();
  expect(await copied(page)).toEqual([text, text]);
  // Done, held: the panel closes, and the repeats never open it again from the button.
  await connectPanel(page).getByRole("button", { name: "Done" }).focus();
  await page.keyboard.down("Enter");
  await expect(connectPanel(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
  // The key is still down: its repeats now reach the button that opened the panel.
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.clock.runFor(500);
  await expect(connectPanel(page)).toHaveCount(0);
});

test("Connect an app: an app picked before the panel's first frames stays picked", async ({
  page,
}) => {
  await open(page, "paired");
  await toggleKey(page);
  // No frame comes until the page's clock runs: the segment is focused and pressed first, as on a
  // busy machine. (A focus fix that ran a few frames after opening took this press for itself.)
  await pauseAhead(page);
  await press(settings(page).getByRole("button", { name: "Connect an App" }));
  await expect(segment(page, "Claude Desktop")).toHaveAttribute("aria-pressed", "true");
  await segment(page, "Cursor").focus();
  await page.clock.runFor(100);
  await expect(segment(page, "Cursor")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(segment(page, "Cursor")).toHaveAttribute("aria-pressed", "true");
  await page.clock.resume();
  await expect(connectPanel(page)).toContainText("~/.cursor/mcp.json");
});

test("Connect an app: a slow answer for the first app never shows under the second", async ({
  page,
}) => {
  await open(page, "paired");
  await toggleKey(page);
  await mock(page, "hold", "clients.setupText");
  await press(settings(page).getByRole("button", { name: "Connect an App" }));
  await expect(segment(page, "Claude Desktop")).toHaveAttribute("aria-pressed", "true");
  await press(segment(page, "Cursor"));
  await expect(connectPanel(page)).toContainText("~/.cursor/mcp.json");
  const code = connectPanel(page).locator("pre");
  await expect(code).toHaveText("");
  await expect(
    connectPanel(page).getByRole("button", { name: "Copy", exact: true }),
  ).toHaveAttribute("aria-disabled", "true");
  await mock(page, "release", "clients.setupText");
  const cursorText = await page.evaluate(() => window.__settingsMock?.setupText("cursor"));
  await expect(code).toHaveText(cursorText ?? "?");
  await page.clock.runFor(500);
  await expect(code).toHaveText(cursorText ?? "?");
});

test("a held Escape on the pairing panel closes the panel only, never Settings behind it", async ({
  page,
}) => {
  await open(page, "paired");
  await toggleKey(page);
  await ask(page, "Kestrel");
  await expect(panel(page).getByRole("radio", { name: "Read" })).toBeFocused();
  await page.keyboard.down("Escape");
  await expect(panel(page)).toHaveCount(0);
  // The key is still down: its repeats now reach Settings.
  for (let i = 0; i < 3; i++) await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  await page.clock.runFor(500);
  // Settings that closes is still seen while it fades: looked at once nothing moves.
  await still(page, ".sq-settings");
  await expect(settings(page)).toHaveAttribute("data-open", "");
  expect((await list(page))?.pending).toEqual(["Kestrel"]);
});

test("Connect an app: arrows, Home and End move along the apps; focus stays where it is put", async ({
  page,
}) => {
  await open(page, "paired");
  await toggleKey(page);
  await press(settings(page).getByRole("button", { name: "Connect an App" }));
  await expect(segment(page, "Claude Desktop")).toBeFocused();
  await page.keyboard.press("End");
  await expect(segment(page, "VS Code")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(segment(page, "Cursor")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(segment(page, "Claude Desktop")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(segment(page, "Claude Code")).toHaveAttribute("aria-pressed", "true");
  // A few frames later focus is still where the person put it.
  await page.keyboard.press("ArrowRight");
  await page.clock.runFor(200);
  await expect(segment(page, "Cursor")).toBeFocused();
  await expect(segment(page, "Claude Code")).toHaveAttribute("aria-pressed", "true");
});

test("Connect an app: a text of 100,000 characters with a direction override keeps Done and Copy in view", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-settings--connect-hostile-text");
  const code = connectPanel(page).locator("pre");
  await expect(code).not.toHaveAttribute("data-loading");
  const shown = await code.evaluate((el) => ({
    length: el.textContent?.length ?? 0,
    override: el.textContent?.includes("\u202E") ?? false,
    markup: el.children.length,
  }));
  // Shown whole and exactly (the override stays in the text it copies), as text.
  expect(shown.length).toBeGreaterThan(100_000);
  expect(shown).toMatchObject({ override: true, markup: 0 });
  // Done and Copy are visible, inside the window, and reachable by keyboard.
  const view = page.viewportSize() ?? { width: 0, height: 0 };
  for (const name of ["Done", "Copy"]) {
    const button = connectPanel(page).getByRole("button", { name, exact: true });
    await expect(button).toBeInViewport({ ratio: 1 });
    const box = await button.boundingBox();
    expect(box && box.y >= 0 && box.y + box.height <= view.height).toBe(true);
    expect(box && box.x >= 0 && box.x + box.width <= view.width).toBe(true);
  }
  // WebKit (Safari) does not Tab to buttons by default; the order is checked in Chromium.
  if (browserName === "chromium") {
    await expect(segment(page, "Claude Desktop")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      connectPanel(page).getByRole("button", { name: "Done", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      connectPanel(page).getByRole("button", { name: "Copy", exact: true }),
    ).toBeFocused();
  }
});
