import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// An agent at work, seen from the main window (round 12, board 1, option A), on the mock core
// (App/Agents at work › Live): agent apps connect and act through `__agentsMock.app(name)`.

const LIVE = "app-agents-at-work--live";
// An app's name is isolated from the sentence around it.
const named = (app: string) =>
  `${String.fromCodePoint(0x2068)}${app}${String.fromCodePoint(0x2069)}`;

const acorn = (page: Page) => page.locator("#sq-agents-acorn");
const capsule = (page: Page) => page.locator(".sq-agent-capsule");
const popover = (page: Page) => page.getByRole("dialog", { name: "Agents" });
const calls = async (page: Page, command: string) =>
  ((await page.evaluate(() => window.__agentsMock?.calls())) ?? []).filter((c) => c === command);
const history = async (page: Page) =>
  (await page.evaluate(() => window.__agentsMock?.history())) ?? [];

async function connect(page: Page, app: string): Promise<void> {
  await page.evaluate((app) => {
    window.__agentsMock?.app(app);
  }, app);
}

/** What an app does: reads, tags three pictures, or makes the collection "Picks". */
async function act(page: Page, app: string, what: "read" | "tag" | "collect"): Promise<void> {
  await page.evaluate(
    async ([app, what]) => {
      const c = window.__agentsMock?.app(app);
      if (!c) throw new Error("No story");
      if (what === "collect") {
        await c.call("collections.create", { name: "Picks" });
        return;
      }
      const { rows } = await c.call("items.query", {});
      if (what === "tag") {
        await c.call("tags.add", { name: "serif", itemIds: rows.slice(0, 3).map((r) => r[0]) });
      }
    },
    [app, what] as const,
  );
}

/** Pauses the page's clock a second ahead (a stall may pass that second: try again). */
async function pauseAhead(page: Page): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const t0 = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(t0 + 1000);
      return;
    } catch (error) {
      if (attempt >= 5 || !String(error).includes("fast-forward to the past")) throw error;
    }
  }
}

/** Everything the shell's announcer says from now on. */
async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const el = document.querySelector("[data-announcer]");
    const w = window as unknown as { __said: string[] };
    w.__said = [];
    if (el)
      new MutationObserver(() => {
        if (el.textContent) w.__said.push(el.textContent);
      }).observe(el, { childList: true, characterData: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { __said: string[] }).__said);
}

test("an app connects (a dot), works (the capsule), and two seconds after its last command the dot is back", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, LIVE);
  await expect(acorn(page)).toHaveAccessibleName("Agents: none working");
  await connect(page, "Claude Desktop");
  await expect(acorn(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  await expect(page.locator(".sq-shell-acorn-dot")).toBeVisible();
  const said = await listen(page);
  await pauseAhead(page);
  await act(page, "Claude Desktop", "tag");
  await expect(capsule(page)).toContainText(`${named("Claude Desktop")} is tagging`);
  await expect(acorn(page)).toHaveCount(0);
  await page.clock.runFor(1900);
  await expect(capsule(page)).not.toHaveAttribute("data-leaving");
  await page.clock.runFor(200);
  await page.clock.resume();
  await expect(capsule(page)).toHaveCount(0);
  await expect(page.locator(".sq-shell-acorn-dot")).toBeVisible();
  await expect(acorn(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  // Said once when it started, not for each of its two commands.
  const told = (await said()).filter((s) => s.includes("Claude Desktop"));
  expect(told).toHaveLength(1);
  expect(told[0]).toMatch(/ is (searching|tagging)$/);
});

test("Pause sends one pause on a double click; the acorn then carries the pause mark and opens the popover", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, LIVE);
  await connect(page, "Claude Desktop");
  await expect(acorn(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  await pauseAhead(page);
  await act(page, "Claude Desktop", "tag");
  const pause = capsule(page).getByRole("button", { name: "Pause" });
  await expect(pause).toBeVisible();
  // A slow core: the second click comes while the first is still on its way.
  await page.evaluate(() => window.__agentsMock?.hold("clients.setAccess"));
  await pause.dblclick();
  await page.evaluate(() => window.__agentsMock?.release("clients.setAccess"));
  await page.clock.resume();
  await expect(acorn(page)).toHaveAccessibleName("Agents are paused");
  await expect(page.locator(".sq-shell-acorn-paused")).toBeVisible();
  expect(await calls(page, "clients.setAccess")).toHaveLength(1);
  // A click on the paused acorn opens the popover; it never resumes by itself.
  await acorn(page).click();
  await expect(popover(page).getByRole("button", { name: "Resume all" })).toBeVisible();
  expect(await calls(page, "clients.setAccess")).toHaveLength(1);
});

test("the popover by keyboard: Enter on the acorn opens it, Escape closes it and focus is back on the acorn", async ({
  page,
}) => {
  await openStory(page, LIVE);
  // Nothing connected: the built acorn, which opens nothing.
  await expect(acorn(page)).not.toHaveAttribute("aria-haspopup");
  await connect(page, "Claude Desktop");
  await expect(acorn(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  await acorn(page).focus();
  await page.keyboard.press("Enter");
  const pauseAll = popover(page).getByRole("button", { name: "Pause all" });
  await expect(pauseAll).toBeFocused();
  await expect(
    popover(page).getByRole("listitem").filter({ hasText: "Claude Desktop" }),
  ).toContainText("Connected");
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await expect(acorn(page)).toBeFocused();
  // Open Agents page: Settings, on Agents.
  await page.keyboard.press("Enter");
  await expect(pauseAll).toBeFocused();
  await popover(page).getByRole("button", { name: "Open Agents page" }).focus();
  await page.keyboard.press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Agents" })).toBeVisible();
});

test("Undo on a row undoes that change and the row says so; Cmd+Z takes the undo back", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, LIVE);
  await connect(page, "Claude Desktop");
  await expect(acorn(page)).toHaveAccessibleName(`${named("Claude Desktop")} is connected`);
  await pauseAhead(page);
  await act(page, "Claude Desktop", "collect");
  await expect(capsule(page)).toBeVisible();
  // Once the app has stopped, the acorn opens the popover.
  await page.clock.runFor(2100);
  await page.clock.resume();
  await expect(capsule(page)).toHaveCount(0);
  await acorn(page).click();
  const row = popover(page).getByRole("listitem").filter({ hasText: "Picks" });
  const undo = row.getByRole("button", { name: /^Undo: / });
  await expect(undo).toHaveCSS("opacity", "0");
  await row.hover();
  await expect(undo).toHaveCSS("opacity", "1");
  await undo.click();
  await expect(row).toContainText("Undone by you");
  expect(await history(page)).toContainEqual({ command: "collections.create", undone: true });
  // The undo is the person's own change, on the window's undo log.
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(async () => (await history(page)).find((a) => a.command === "collections.create"))
    .toEqual({ command: "collections.create", undone: false });
});

test("a read makes the app work but gives no row, so nothing it only read has an Undo", async ({
  page,
}) => {
  await page.clock.install();
  await openStory(page, LIVE);
  await connect(page, "Cursor");
  await expect(acorn(page)).toHaveAccessibleName(`${named("Cursor")} is connected`);
  await pauseAhead(page);
  await act(page, "Cursor", "read");
  await expect(capsule(page)).toContainText(`${named("Cursor")} is searching`);
  await page.locator("#sq-agents-capsule").click();
  await page.clock.resume();
  await expect(popover(page)).toBeVisible();
  // The popover stays open as the capsule leaves and the acorn comes back.
  await expect(capsule(page)).toHaveCount(0, { timeout: 10_000 });
  await expect(popover(page)).toBeVisible();
  await expect(popover(page).getByText("Just now")).toHaveCount(0);
  await expect(popover(page).getByRole("button", { name: /^Undo/ })).toHaveCount(0);
});
